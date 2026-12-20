const assert = require("node:assert/strict"),
  crypto = require("node:crypto"),
  http = require("node:http"),
  fs = require("node:fs"),
  path = require("node:path");
module.exports = async ({
  api,
  js,
  waitFor,
  click,
  clickText,
  input,
  check,
  screenshot,
  window,
  token,
  sessionID,
  secondarySessionID,
  reportDir,
}) => {
  // The model-setup empty state intentionally hides the composer until a model
  // is configured. Authoring smoke needs a configured draft before its UI checks.
  await api('/providers', 'POST', {
    id: 'studio-smoke', displayName: 'Studio smoke', protocol: 'openai-compatible',
    baseURL: 'http://127.0.0.1:1', models: [{ id: 'mock' }],
  });
  await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['providers']});const {useDraftStore}=await import('/src/state/draftStore.ts');useDraftStore.getState().setModel({provider:'studio-smoke',model:'mock'});})()`);
  await require("./studio-creation.cjs")({ api, js, click, waitFor, check, screenshot });
  const calls = [];
  let writes = 0;
  const upstream = http.createServer((req, res) => {
    calls.push({ url: req.url, method: req.method });
    res.setHeader("Content-Type", "application/json");
    if (req.method === "POST") {
      writes++;
      res.end(JSON.stringify({ success: true, id: "issue-created" }));
      return;
    }
    res.end(
      JSON.stringify({
        items: [
          {
            id: req.url.startsWith("/mail") ? "mail-1" : "issue-1",
            title: req.url.startsWith("/mail")
              ? "Message about issue-1"
              : "Investigate report",
          },
        ],
        total: 42,
      }),
    );
  });
  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  try {
    for (const [id, part, write] of [
      ["fixture-mail", "mail", false],
      ["fixture-issues", "issues", true],
    ]) {
      const manifest = `id: ${id}\nname: ${id}\nversion: 1.0.0\nauth:\n  required: false\nendpoints:\n  api:\n    kind: rest\n    url: http://127.0.0.1:${upstream.address().port}/${part}\n    widget_writes: ${write}\n`;
      await api("/plugins/install", "POST", {
        packageJSON: JSON.stringify({
          kind: "pudding.plugin.package",
          schema_version: 1,
          plugin: { id, name: id, version: "1.0.0" },
          files: [{ path: "plugin.yaml", content: manifest }],
        }),
      });
    }
    for (const [id, name] of [["fixture-issues-a", "Issue account A"], ["fixture-issues-b", "Issue account B"]]) {
      await api(`/plugin-connections/${id}`, "PUT", {
        pluginID: "fixture-issues",
        name,
        authType: "none",
      });
    }
    await js(
      `(async()=>{const {router}=await import('/src/main.tsx');const {createWidgetSourceTools}=await import('/src/mcp/widgetSourceTools.ts');window.__widgetTools=createWidgetSourceTools(${JSON.stringify(token)},router.options.context.queryClient);window.__widgetTool=async(name,args)=>window.__widgetTools.find(t=>t.name===name).handler({...args,_pudding_session_id:${JSON.stringify(sessionID)}})})()`,
    );
    const toolRaw = (name, args) => js(
        `window.__widgetTool(${JSON.stringify(name)},${JSON.stringify(args)})`,
      );
    const tool = async (name, args) => {
      const result = await toolRaw(name, args);
      return JSON.parse(result.content.find((c) => c.type === "text").text);
    };
    const registeredWidgetAuthoringPlugin = () => js(`import('/src/api/client.ts').then(m => m.listPlugins(${JSON.stringify(token)})).then(result => result.plugins.find(plugin => plugin.id === 'widget-authoring'))`);
    await waitFor(registeredWidgetAuthoringPlugin, "widget plugin registration");
    const widgetAuthoringPlugin = await registeredWidgetAuthoringPlugin();
    assert.equal(widgetAuthoringPlugin.requiredMode, "code", "widget plugin detail and loading require Code mode");
    assert.equal(await js(`window.__widgetTools.every(tool => tool.capability === 'code')`), true, "widget tools match the plugin's Code mode requirement");
    check("widget plugin and tools consistently require Code mode");
    const prematurePage = await js(`(async()=>{
      const {widgetPage}=await import('/src/studio/pageControls.ts');
      const node=document.createElement('webview');
      node.dataset.widgetGuest='premature-probe';
      node.dataset.sessionId='library';
      document.body.append(node);
      try {
        let nativeError='';
        try { node.getZoomFactor(); } catch (error) { nativeError=error.message; }
        return {nativeError, exposed:Boolean(widgetPage('premature-probe','library'))};
      } finally { node.remove(); }
    })()`);
    assert.match(prematurePage.nativeError, /dom-ready/, 'Electron rejects webview methods before dom-ready');
    assert.equal(prematurePage.exposed, false, 'widget controls do not expose a premature webview');
    check('widget page controls wait for the native webview to be ready');
    const filePatch = (await api("/tools/builtin")).tools.find((item) => item.id === "builtin_file_patch");
    assert.equal(filePatch?.capability, "code", "the pinned Core exposes Code mode widget editing");
    assert.ok(filePatch.inputSchema.properties.scope.enum.includes("widget"), "file patch accepts widget scope");
    assert.ok(filePatch.inputSchema.properties.widget_id && filePatch.inputSchema.properties.expectedDraftHash, "widget patch accepts an explicit widget and draft hash");
    check("pinned Core exposes scoped widget file editing");
    const draftWrite = (id, path, content, expectedDraftHash) => api(`/studio/items/${id}/draft/file`, "PUT", { path, content, expectedDraftHash });
    const draftRead = (id, path) => api(`/studio/items/${id}/draft/file?path=${encodeURIComponent(path)}`);
    const schema = {
      type: "object",
      properties: { page: { type: "integer", minimum: 1, maximum: 10 } },
      required: ["page"],
      additionalProperties: false,
    };
    const query = (source) => ({
      source,
      kind: "rest",
      effectHint: "read",
      description: `Read ${source}`,
      inputSchema: schema,
      request: {
        method: "GET",
        path: "/items",
        query: { page: { $input: "/page" } },
      },
      result: { rows: "/items", total: "/total" },
    });
    const manifest = {
      schemaVersion: 1,
      sdkVersion: "1",
      entry: "src/App.tsx",
      sources: {
        mail: { pluginID: "fixture-mail", endpoint: "api" },
        issues: { pluginID: "fixture-issues", endpoint: "api" },
      },
      operations: {
        mail: query("mail"),
        issues: query("issues"),
        create: {
          source: "issues",
          kind: "rest",
          effectHint: "write",
          description: "Create fixture issue",
          inputSchema: {
            type: "object",
            properties: { title: { type: "string", maxLength: 100 } },
            required: ["title"],
            additionalProperties: false,
          },
          request: {
            method: "POST",
            path: "/items",
            body: { title: { $input: "/title" } },
          },
          result: { success: { pointer: "/success", equals: true } },
        },
      },
    };
    const code = `import {useState} from 'react';import {useQuery,pudding} from '@pudding/widget';import {Button,Card,CardHeader,CardTitle,CardContent} from '@pudding/ui';
export default function App(){const [page,setPage]=useState(1);const mail=useQuery<{items:{id:string;title:string}[];total:number}>('mail',{page},{refreshMS:30000});const issues=useQuery<{items:{id:string;title:string}[];total:number}>('issues',{page:1});const [state,setState]=useState('');return <main className="grid grid-cols-2 gap-4"><Card><CardHeader><CardTitle>Mail</CardTitle></CardHeader><CardContent>{mail.error?<p>{mail.error.message}</p>:mail.data?<><p>{mail.data.data.items[0].title}</p><p>Total {mail.data.data.total}</p></>:<p>Loading</p>}<Button onClick={()=>setPage(p=>p+1)}>Next page</Button></CardContent></Card><Card><CardHeader><CardTitle>Issues</CardTitle></CardHeader><CardContent><p>{issues.data?.data.items[0].title}</p><Button onClick={()=>issues.refetch()}>Refresh issues</Button><Button onClick={()=>{void pudding.action('create',{title:'From mail-1'}).then((r:any)=>setState(r.state),e=>setState(e.message))}}>Create issue</Button><Button onClick={()=>{void pudding.links.create({left:{source:'mail',entityType:'message',entityID:'mail-1'},right:{source:'issues',entityType:'issue',entityID:'issue-1'}}).then(()=>setState('linked'),e=>setState(e.message))}}>Link items</Button><Button onClick={()=>{void pudding.requestAgent({prompt:'Explain the selected records',context:{id:'mail-1'}}).then(()=>setState('sent'),e=>setState(e.message))}}>Ask agent</Button><p>{state}</p></CardContent></Card></main>}`;
    const files = {
      "widget.json": JSON.stringify(manifest),
      "src/App.tsx": code,
    };
    const originalCount=(await api('/studio/items')).items.length;
    assert.equal(originalCount, 0, 'isolated widget smoke starts with an empty library');
    await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{view:'studio'}}))`);
    await waitFor(() => js(`Boolean(document.querySelector('[data-studio] [data-widget-template="report"]'))`), 'widget template chooser');
    const emptyLayout = await js(`(()=>{const pane=document.querySelector('[data-studio]');const empty=pane.querySelector('[data-studio-empty]');const buttons=[...pane.querySelectorAll('button')].map(button=>button.textContent.trim());return {paneWidth:pane.getBoundingClientRect().width,emptyWidth:empty.getBoundingClientRect().width,aside:!!pane.querySelector('aside'),search:!!pane.querySelector('input[placeholder="搜索内容"]'),appEntry:buttons.some(label=>label==='fixture-mail'||label==='fixture-issues'),newButtons:buttons.filter(label=>label==='开始创作').length}})()`);
    assert.ok(Math.abs(emptyLayout.paneWidth-emptyLayout.emptyWidth)<2, 'empty state spans the widget page');
    assert.equal(emptyLayout.aside, false, 'empty library has no list column');
    assert.equal(emptyLayout.search, false, 'empty library has no search field');
    assert.equal(emptyLayout.appEntry, false, 'empty library has no plugin shortcuts');
    assert.equal(emptyLayout.newButtons, 0, 'empty library has one primary action in the content area');
    const previewInset = await js(`(()=>{const card=document.querySelector('[data-widget-template="report"]');return card.firstElementChild.getBoundingClientRect().top-card.getBoundingClientRect().top})()`);
    assert.ok(previewInset < 3, `template preview should meet the card border, inset=${previewInset}`);
    const artworkInsets = await js(`[...document.querySelectorAll('[data-widget-template]:not([data-widget-template="blank"])')].map(card=>{const preview=card.firstElementChild.getBoundingClientRect();const art=card.firstElementChild.firstElementChild.getBoundingClientRect();return {top:art.top-preview.top,bottom:preview.bottom-art.bottom}})`);
    assert.ok(artworkInsets.every(({ top, bottom }) => top >= 10 && top <= 14 && bottom >= 10 && bottom <= 14), `template artwork should have even vertical padding: ${JSON.stringify(artworkInsets)}`);
    const cardPositions = await js(`[...document.querySelectorAll('[data-widget-template]')].map(card=>({rowTop:card.getBoundingClientRect().top,previewBottom:card.firstElementChild.getBoundingClientRect().bottom,titleTop:card.children[1].firstElementChild.getBoundingClientRect().top,titleBottom:card.children[1].firstElementChild.getBoundingClientRect().bottom,hintTop:card.children[1].lastElementChild.getBoundingClientRect().top}))`);
    for (const key of ['previewBottom', 'titleTop', 'hintTop']) {
      for (const card of cardPositions) {
        const positions = cardPositions.filter((other) => Math.abs(other.rowTop - card.rowTop) < 2).map((other) => other[key]);
        assert.ok(Math.max(...positions) - Math.min(...positions) < 2, `template ${key} should align within each row`);
      }
    }
    assert.ok(cardPositions.every((card) => card.hintTop - card.titleBottom <= 12), 'template descriptions should sit close to their titles');
    const narrowLayout = await js(`(()=>{const grid=document.querySelector('[data-widget-template]').parentElement;grid.style.width='340px';const cards=[...grid.querySelectorAll('[data-widget-template]')];const result=cards.map(card=>({left:card.getBoundingClientRect().left,top:card.getBoundingClientRect().top,overflow:card.scrollWidth-card.clientWidth}));grid.style.width='';return result})()`);
    assert.ok(narrowLayout.every((card) => Math.abs(card.left - narrowLayout[0].left) < 2 && card.overflow <= 1), 'narrow widget should show one card per row without clipping');
    assert.ok(narrowLayout.every((card, index) => index === 0 || card.top > narrowLayout[index - 1].top), 'narrow widget cards should stack vertically');
    await js(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
    await new Promise((resolve) => setTimeout(resolve, 120));
    await screenshot('widget-library-empty');
    const emptySessions=(await api('/sessions')).sessions.length;
    await click('[data-widget-template="report"]');
    await waitFor(() => js(`new URL(location.href).searchParams.get('widgetDraft') === 'new:report'`), 'document starter opens draft');
    assert.equal(await js(`Array.from(document.querySelectorAll('textarea')).some(el=>el.value.includes('template: "report"'))`), true, 'starter choice is visible in the authoring request');
    assert.equal(await js(`Array.from(document.querySelectorAll('textarea')).some(el=>el.value.includes('确认正常再启用'))`), true, 'new widget request requires activation before reporting completion');
    assert.equal((await api('/sessions')).sessions.length, emptySessions, 'empty-state action must not create a session');
    await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{session:${JSON.stringify(sessionID)}}}))`);
    check('empty library uses a full-width primary action without plugin shortcuts or an early session');
    const openedDraft = await tool("widget_draft_open", { name: 'Combined plugin widget', clientRequestID: crypto.randomUUID() });
    assert.match(openedDraft.nextStep, /builtin_file_patch.*scope=widget.*expectedDraftHash/);
    let draftHash = openedDraft.draft.draftHash;
    await assert.rejects(
      () => draftWrite(openedDraft.widget.id, "fixtures/mail.json", "{}", draftHash),
      /invalid changed source path/,
    );
    for (const [path, content] of Object.entries(files)) {
      draftHash = (await draftWrite(openedDraft.widget.id, path, content, draftHash)).draftHash;
    }
    assert.equal((await api(`/studio/items/${openedDraft.widget.id}/revisions`)).revisions.length, 0, 'draft edits do not create versions');
    let { widget: w } = await tool("widget_commit", { id: openedDraft.widget.id, expectedDraftHash: draftHash });
    assert.equal((await api(`/studio/items/${w.id}/revisions`)).revisions.length,1);
    const workspacePresentation = () => js(`import('/src/state/workspaceStore.ts').then(m=>m.getWorkspaceSessionUI(${JSON.stringify(sessionID)}).presentation)`);
    await waitFor(() => js(`import('/src/state/workspaceStore.ts').then(m=>m.getWorkspaceSessionUI(${JSON.stringify(sessionID)}).activeTab.startsWith('studio:'))`), 'committed widget selected while workspace remains collapsed');
    assert.equal(await workspacePresentation(), 'hidden', 'widget commit does not open the workspace');
    assert.ok((await tool('widget_open', { id: w.id })).item, 'widget open mounts the resource');
    await js(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
    assert.equal(await workspacePresentation(), 'hidden', 'widget open does not open the workspace');
    const first = w.headRevision;
    const preview = await tool("widget_preview", { id: w.id });
    assert.equal(preview.ok, true, JSON.stringify(preview));
    await waitFor(() => js(`Boolean(document.querySelector('[data-widget-preview-pip]'))`), 'widget appears in its collapsed resource card');
    assert.equal(await workspacePresentation(), 'hidden', 'widget preview does not open the workspace');
    await click('[data-conversation-activity-card] button[aria-label$="Combined plugin widget"]');
    await waitFor(async () => (await workspacePresentation()) !== 'hidden', 'user opens the widget workspace');
    const runtime = () =>
      js(
        `import('/src/studio/runtime.ts').then(m=>m.inspectWidget(${JSON.stringify(w.id)},${JSON.stringify(first)}))`,
      );
    await waitFor(() => js(`Boolean(document.querySelector('button[aria-label="账号 fixture-issues · issues"]'))`), "contextual account selector");
    assert.equal(await js(`document.body.textContent.includes('连接与权限')`), false);
    assert.equal(calls.length, 0, "ambiguous account must not dispatch a query");
    await js(`document.querySelector('button[aria-label="账号 fixture-issues · issues"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', button: 0 }))`);
    await waitFor(() => js(`Boolean([...document.querySelectorAll('[role="option"]')].find(option => option.textContent.trim() === 'Issue account A'))`), "account option");
    const optionPoint = await js(`(() => { const r = [...document.querySelectorAll('[role="option"]')].find(option => option.textContent.trim() === 'Issue account A').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
    window.webContents.sendInputEvent({ type: "mouseMove", ...optionPoint });
    window.webContents.sendInputEvent({ type: "mouseDown", ...optionPoint, button: "left", clickCount: 1 });
    window.webContents.sendInputEvent({ type: "mouseUp", ...optionPoint, button: "left", clickCount: 1 });
    await waitFor(async () => (await api(`/studio/items/${w.id}`)).bindings.issues === "fixture-issues-a", "selected account persisted");
    w = await api(`/studio/items/${w.id}`);
    await waitFor(
      () => js(`Boolean(document.querySelector('webview[title="Combined plugin widget"]'))`),
      "generated frame",
      30000,
    );
    await waitFor(async () => {
      try { return (await runtime()).text.includes("Message about issue-1"); }
      catch { return false; }
    }, "live plugin queries", 30000);
    const inspectionResult = await toolRaw("widget_inspect", { id: w.id });
    const inspected = JSON.parse(inspectionResult.content.find((c) => c.type === "text").text);
    assert.match(inspected.runtime.text, /Total 42/);
    assert.deepEqual(inspected.runtime.errors, []);
    assert.ok(inspected.runtime.layout.viewportWidth > 0, 'inspection reports mounted viewport width');
    assert.equal(typeof inspected.runtime.layout.horizontalOverflow, 'boolean');
    assert.equal(inspected.activation.required, true, 'inspection identifies the unactivated first revision');
    assert.equal(inspected.activation.tool, 'widget_activate');
    assert.equal(inspected.activation.input.revisionHash, first);
    assert.equal(inspectionResult.content.filter((c) => c.type === "image" && c.mimeType === "image/png").length, 1, "inspection returns a screenshot image block");
    assert.ok(calls.length > 0, "preview reads the connected plugins");
    assert.equal(await js(`document.querySelectorAll('[data-widget-guest]').length`), 1, 'main view and preview share one runtime');
    assert.equal(await js(`document.querySelectorAll('[data-widget-preview-pip]').length`), 0, 'open workspace has no duplicate picture-in-picture');
    const originalGuestID = await js(`document.querySelector('[data-widget-guest]').getWebContentsId()`);
    const directGuest = require('electron').webContents.fromId(originalGuestID);
    assert.equal(directGuest.mainFrame.frames.length, 0, 'generated widget renders directly in the guest');
    const isolation = await directGuest.mainFrame.executeJavaScript(`(async()=>({
      topLevel: window.top === window,
      origin: self.origin,
      storage: (()=>{try{localStorage.setItem('widget-isolation-check','1');return true}catch{return false}})(),
      node: typeof window.require,
      process: typeof window.process,
      desktopBridge: typeof window.puddingElectronDesktop,
      hostDOM: Boolean(document.querySelector('[data-widget-guest]')),
      csp: document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content,
      network: await fetch('https://example.com/widget-blocked').then(()=>true,()=>false),
    }))()`);
    const { csp, ...surface } = isolation;
    assert.deepEqual(surface, {
      topLevel: true, origin: 'null', storage: false,
      node: 'undefined', process: 'undefined', desktopBridge: 'undefined',
      hostDOM: false, network: false,
    }, 'direct widget page remains isolated from Electron, host DOM, and the network');
    assert.match(csp, /connect-src 'none'/);
    assert.match(csp, /frame-src 'none'/);
    await directGuest.mainFrame.executeJavaScript(`location.assign('https://example.com/widget-blocked-navigation');true`);
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(directGuest.getURL(), 'pudding-widget://runtime/', 'guest cannot navigate outside its dedicated page');
    assert.equal(await js(`document.querySelector('[data-widget-guest]').dataset.widgetReady`), 'true', 'blocked navigation keeps the current runtime connected');
    const widgetTopBeforeFind = await js(`document.querySelector('[data-widget-guest]').getBoundingClientRect().top`);
    await click('button[aria-label="更多操作"]');
    await clickText(`在页面中查找${process.platform === 'darwin' ? '⌘F' : 'Ctrl+F'}`, '[role="menuitem"]');
    assert.equal(await js(`document.querySelector('[data-widget-guest]').getBoundingClientRect().top`), widgetTopBeforeFind, 'floating find does not resize the widget');
    assert.equal(await js(`Boolean(document.querySelector('[data-slot="popover-content"] input[aria-label="查找"]'))`), true, 'find opens in a floating popover');
    await new Promise(resolve => setTimeout(resolve, 250));
    const findFocus = await js(`({onInput:document.activeElement===document.querySelector('[data-slot="popover-content"] input[aria-label="查找"]'),active:document.activeElement?.outerHTML?.slice(0,400)})`);
    assert.equal(findFocus.onInput, true, `opening widget find leaves its input focused after the menu closes: ${findFocus.active}`);
    await window.webContents.insertText('Total 42');
    await waitFor(() => js(`document.querySelector('input[aria-label="查找"]')?.parentElement?.textContent.includes('1/1')`), 'native widget find returns a match count');
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(await js(`document.querySelector('input[aria-label="查找"]')?.parentElement?.textContent.includes('1/1')`), true, 'find count remains visible after native updates settle');
    await screenshot('widget-find-floating');
    await click('button[aria-label="关闭查找"]');
    await click('button[aria-label="更多操作"]');
    await click('button[aria-label="放大"]');
    assert.equal(await js(`document.querySelector('[data-widget-guest]').getZoomFactor()`), 1.1, 'widget zoom changes the native guest');
    await click('button[aria-label="重置缩放"]');
    assert.equal(await js(`document.querySelector('[data-widget-guest]').getZoomFactor()`), 1, 'widget zoom resets to 100%');
    await js(`(()=>{const guest=document.querySelector('[data-widget-guest]');guest.__print=guest.print;guest.print=(options)=>{window.__widgetPrintOptions=options;return Promise.resolve()}})()`);
    await clickText(`打印…${process.platform === 'darwin' ? '⌘P' : 'Ctrl+P'}`, '[role="menuitem"]');
    assert.deepEqual(await js(`window.__widgetPrintOptions`), { printBackground: true, usePrinterDefaultPageSize: true }, 'widget print invokes the native webview API with backgrounds');
    await js(`(()=>{const guest=document.querySelector('[data-widget-guest]');guest.print=guest.__print;delete guest.__print})()`);
    check('widget find, print and zoom use the native guest without an iframe');
    check("authoring tools save, build, preview real plugin data and inspect live requests");
    await js(`import('/src/state/workspaceStore.ts').then(m=>m.setWorkspaceOpen(${JSON.stringify(sessionID)},false))`);
    assert.equal(await js(`import('/src/state/workspaceStore.ts').then(m=>m.getWorkspaceSessionUI(${JSON.stringify(sessionID)}).presentation)`), 'hidden');
    assert.equal((await tool('widget_preview', { id: w.id })).ok, true);
    assert.equal(await js(`import('/src/state/workspaceStore.ts').then(m=>m.getWorkspaceSessionUI(${JSON.stringify(sessionID)}).presentation)`), 'hidden', 'preview does not reopen a collapsed workspace');
    await waitFor(() => js(`Boolean(document.querySelector('[data-widget-preview-pip]'))`), 'preview picture-in-picture with collapsed workspace');
    const pipPlacement = await js(`(()=>{const pip=document.querySelector('[data-widget-preview-pip]');const rect=pip.getBoundingClientRect();return {session:pip.closest('[data-session-id]')?.dataset.sessionId,group:!!pip.closest('[data-conversation-activity-card]'),width:rect.width,height:rect.height}})()`);
    assert.equal(pipPlacement.session, sessionID);
    assert.equal(pipPlacement.group, true, 'widget preview is embedded in the same resource card as browser previews');
    assert.ok(pipPlacement.width <= 260 && pipPlacement.width > 100, 'preview uses the compact resource rail width');
    assert.equal(await js(`document.querySelector('[data-widget-guest]').getWebContentsId()`), originalGuestID, 'collapsing does not replace the guest');
    await waitFor(async () => {
      const guest = require('electron').webContents.fromId(originalGuestID);
      return (await guest.mainFrame.executeJavaScript('innerWidth')) === 1280;
    }, 'desktop viewport for scaled widget preview');
    const collapsedInspection = await toolRaw('widget_inspect', { id: w.id });
    const collapsedResult = JSON.parse(collapsedInspection.content.find(c=>c.type==='text').text);
    assert.equal(collapsedResult.runtime.layout.viewportWidth, 1280, 'picture-in-picture scales a desktop layout instead of squeezing the widget');
    await screenshot('widget-resource-card-pip');
    await js(`document.querySelector('[data-widget-preview-pip]').closest('[data-conversation-activity-card]').style.maxHeight='100px'`);
    await waitFor(() => js(`(()=>{const host=document.querySelector('[data-widget-runtime][data-presentation="pip"]');const card=document.querySelector('[data-widget-preview-pip]').closest('[data-conversation-activity-card]');return host && host.getBoundingClientRect().bottom<=card.getBoundingClientRect().bottom+1})()`), 'preview clips to its scrolling resource card');
    await js(`document.querySelector('[data-widget-preview-pip]').closest('[data-conversation-activity-card]').style.maxHeight=''`);
    assert.equal(collapsedInspection.content.filter((c) => c.type === 'image' && c.mimeType === 'image/png').length, 1);
    await click('[data-conversation-activity-card] button[aria-label$="Combined plugin widget"]');
    await waitFor(() => js(`!document.querySelector('[data-widget-preview-pip]')`), 'opening the resource card removes the duplicate preview');
    assert.equal(await js(`document.querySelector('[data-widget-guest]').getWebContentsId()`), originalGuestID, 'opening the workspace preserves the guest');
    check('widget preview leaves a collapsed workspace closed while inspection succeeds');
    let currentGuestID = originalGuestID;
    const guestPage = () => require('electron').webContents.fromId(currentGuestID)?.mainFrame;
    assert.equal(guestPage().frames.length, 0, 'widget page has no nested iframe');
    await guestPage().executeJavaScript("window.__widgetSmokeMarker = 'preserved across sessions'");
    await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{session:${JSON.stringify(secondarySessionID)}}}))`);
    await waitFor(() => js(`new URL(location.href).searchParams.get('session') === ${JSON.stringify(secondarySessionID)}`), 'switch away from widget session');
    assert.equal(await guestPage().executeJavaScript("window.__widgetSmokeMarker"), 'preserved across sessions');
    await js(`import('/src/studio/previewRuntime.ts').then(m=>m.closeWidgetPreview())`);
    const readsWhileHidden = calls.length;
    await new Promise((resolve) => setTimeout(resolve, 31_000));
    assert.equal(calls.length, readsWhileHidden, 'hidden widget pauses automatic plugin reads');
    assert.equal((await tool('widget_preview', { id: w.id })).ok, true);
    assert.equal(await js(`Boolean(document.querySelector('[data-widget-preview-pip]'))`), false, 'background sessions do not show previews in the current conversation');
    await waitFor(async () => {
      try { return (await runtime()).text.includes('Total 42'); }
      catch { return false; }
    }, 'background preview reads real plugin data', 30000);
    await screenshot('widget-background-preview');
    const backgroundInspection = await toolRaw('widget_inspect', { id: w.id });
    const backgroundResult = JSON.parse(backgroundInspection.content.find((c) => c.type === 'text').text);
    assert.match(backgroundResult.runtime.text, /Total 42/);
    assert.equal(backgroundInspection.content.filter((c) => c.type === 'image' && c.mimeType === 'image/png').length, 1);
    assert.equal(await js(`Boolean(document.querySelector('[data-widget-preview-pip]'))`), false, 'background inspection stays in its own session');
    window.hide();
    try {
      const hiddenInspection = await toolRaw('widget_inspect', { id: w.id });
      const image = hiddenInspection.content.find(c => c.type === 'image' && c.mimeType === 'image/png');
      assert.ok(image, 'native guest returns a screenshot even when the desktop window is hidden');
      const png = Buffer.from(image.data, 'base64');
      const bitmap = require('electron').nativeImage.createFromBuffer(png).toBitmap();
      const colors = new Set();
      for (let offset=0;offset<bitmap.length;offset+=4*17) colors.add(bitmap.readUInt32LE(offset));
      assert.ok(colors.size > 10, 'hidden-window screenshot contains rendered content, not a blank image');
      assert.equal(window.isVisible(), false, 'inspection does not show a hidden desktop window');
      fs.writeFileSync(path.join(reportDir, 'widget-hidden-inspection.png'), png);
    } finally { window.showInactive(); }
    check('background session and hidden-window inspection return real data and rendered screenshots');
    await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{session:${JSON.stringify(sessionID)}}}))`);
    await waitFor(() => js(`Boolean(document.querySelector('webview[title="Combined plugin widget"]'))`), 'return to widget session');
    await waitFor(() => Boolean(guestPage()), 'widget guest available after returning to the session');
    assert.equal(await guestPage().executeJavaScript("window.__widgetSmokeMarker"), 'preserved across sessions');
    check('session switching retains the mounted widget runtime and pauses hidden reads');
    // Leaving the conversation for a full page keeps the workspace mounted, so its widget never reloads.
    // Close the agent preview first so the workspace tab is the guest's only holder.
    await js(`import('/src/studio/previewRuntime.ts').then(m=>m.closeWidgetPreview())`);
    await waitFor(() => js(`!document.querySelector('[data-widget-runtime][data-presentation="pip"]')`), 'agent preview closed before leaving the conversation');
    await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{view:'tasks'}}))`);
    await waitFor(() => js(`new URL(location.href).searchParams.get('view') === 'tasks' && !document.querySelector('.pudding-agent-console')`), 'switch to the scheduled tasks page');
    await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{session:${JSON.stringify(sessionID)}}}))`);
    await waitFor(() => js(`Boolean(document.querySelector('.pudding-agent-console'))`), 'return to the widget session from a full page');
    assert.equal(await guestPage().executeJavaScript("window.__widgetSmokeMarker"), 'preserved across sessions', 'workspace widget keeps its guest across a full page');
    check('workspace widgets keep their guests while a full page is shown');
    // macOS hands wheel input over drag regions to the window, and Chromium does not move no-drag
    // rects when their container scrolls, so the whole tab scroller must be a no-drag region.
    assert.equal(await js(`getComputedStyle(document.querySelector('.pudding-workspace-stage .pudding-workspace-tabs-scroll')).getPropertyValue('-webkit-app-region')`), 'no-drag', 'workspace tab strip accepts trackpad scrolling');
    const frameClick = (label) =>
      guestPage().executeJavaScript(
        `document.querySelectorAll('button').forEach(b=>{if(b.textContent===${JSON.stringify(label)})b.click()});true`,
      );
    await js(`import('/src/studio/previewRuntime.ts').then(m=>m.closeWidgetPreview())`);
    const issueReads = () => calls.filter((call) => call.method === 'GET' && call.url === '/issues/items?page=1').length;
    const readsBeforeTabReturn = issueReads();
    await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{session:${JSON.stringify(secondarySessionID)}}}))`);
    await waitFor(() => js(`new URL(location.href).searchParams.get('session') === ${JSON.stringify(secondarySessionID)}`), 'leave the connected widget');
    await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{session:${JSON.stringify(sessionID)}}}))`);
    await waitFor(() => js(`new URL(location.href).searchParams.get('session') === ${JSON.stringify(sessionID)}`), 'return to the connected widget');
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(issueReads(), readsBeforeTabReturn, 'returning to a retained widget does not refetch a cached query');
    const mailReads = () => calls.filter((call) => call.method === 'GET' && call.url === '/mail/items?page=1').length;
    const readsBeforeIdle = mailReads();
    await new Promise((resolve) => setTimeout(resolve, 31_000));
    assert.equal(mailReads(), readsBeforeIdle, 'SDK does not schedule refreshes while a widget is visible');
    await frameClick('Refresh issues');
    await waitFor(() => issueReads() === readsBeforeTabReturn + 1, 'explicit widget query refresh');
    check('returning to a widget reuses cached plugin data while explicit refresh still reads');
    const readsBeforeToolbarRefresh = issueReads();
    await click('button[aria-label="刷新小组件"]');
    await waitFor(() => issueReads() === readsBeforeToolbarRefresh + 1, 'toolbar refresh reloads the widget and reads its plugin data');
    currentGuestID = await js(`document.querySelector('[data-widget-guest]').getWebContentsId()`);
    await waitFor(async () => {
      try { return (await guestPage().executeJavaScript('typeof window.__widgetSmokeMarker')) === 'undefined'; }
      catch { return false; }
    }, 'explicit toolbar refresh replaces the widget page');
    check('toolbar refresh explicitly reloads the current widget');
    await frameClick("Next page");
    await waitFor(
      () => calls.some((c) => c.url === "/mail/items?page=2"),
      "pagination",
    );
    assert.match((await runtime()).text, /Total 42/);
    check("two distinct plugin queries, typed paging and source total");
    await frameClick("Create issue");
    await waitFor(async () => (await runtime()).text.includes("请先启用当前小组件版本"), "inactive preview rejects writes");
    assert.equal(writes, 0, "inactive preview must not write to a plugin");
    await waitFor(() => js(`Boolean(document.querySelector('[data-widget-activate]'))`), 'direct activation action for new widget');
    await click('button[aria-label="更多操作"]');
    await clickText('版本历史', '[role="menuitem"]');
    await waitFor(() => js(`Boolean([...document.querySelectorAll('[data-slot="dialog-content"] button')].find(button => button.textContent.trim() === '启用小组件'))`), 'new revision has an activation label in history');
    assert.equal(await js(`Boolean([...document.querySelectorAll('[data-slot="dialog-content"] button')].find(button => button.textContent.trim() === '恢复'))`), false, 'first revision is not called restore');
    await click('[data-slot="dialog-close"]');
    await waitFor(() => js(`!document.querySelector('[data-slot="dialog-overlay"]')`), 'version history closes before activation');
    await click('[data-widget-activate]');
    await waitFor(async () => (await api(`/studio/items/${w.id}`)).activeRevision === first, 'new widget activated from its detail view');
    w = await api(`/studio/items/${w.id}`);
    await frameClick("Create issue");
    await waitFor(
      () => js(`Boolean(document.querySelector('[role="dialog"]'))`),
      "trusted confirmation",
    );
    assert.equal(writes, 0);
    await clickText("取消", '[role="dialog"] button');
    assert.equal(writes, 0);
    await frameClick("Create issue");
    await waitFor(
      () => js(`Boolean(document.querySelector('[role="dialog"]'))`),
      "second confirmation",
    );
    await clickText("确认", '[role="dialog"] button');
    await waitFor(() => writes === 1, "confirmed fixture action");
    await waitFor(
      async () => (await runtime()).text.includes("succeeded"),
      "action result",
    );
    check(
      "cancel sends nothing; explicit host confirmation dispatches one action",
    );
    await frameClick("Link items");
    await waitFor(
      () => js(`Boolean(document.querySelector('[role="dialog"]'))`),
      "link confirmation",
    );
    await clickText("确认", '[role="dialog"] button');
    await waitFor(
      async () => (await api(`/studio/items/${w.id}/links`)).links.length === 1,
      "persisted cross-plugin reference",
    );
    check("user-confirmed cross-plugin entity link retains source identity");
    const userMessages = async () =>
      (await api(`/sessions/${sessionID}/messages`)).messages.filter(
        (m) => m.role === "user",
      );
    const before = (await userMessages()).length;
    await frameClick("Ask agent");
    await waitFor(
      () => js(`Boolean(document.querySelector('[role="dialog"]'))`),
      "agent confirmation",
    );
    assert.equal((await userMessages()).length, before);
    await js(
      `document.querySelector('[role="dialog"] [role="combobox"]').focus()`,
    );
    for (const keyCode of ["Space"]) {
      window.webContents.sendInputEvent({ type: "keyDown", keyCode });
      window.webContents.sendInputEvent({ type: "keyUp", keyCode });
    }
    await waitFor(
      () => js(`Boolean(document.querySelector('[role="option"]'))`),
      "session options",
    );
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "End" });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "End" });
    await waitFor(
      () =>
        js(
          `document.activeElement?.textContent.trim()==='Workspace acceptance'`,
        ),
      "target option focused",
    );
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Return" });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Return" });
    await waitFor(
      () =>
        js(
          `document.querySelector('[role="dialog"] [role="combobox"]')?.textContent.includes('Workspace acceptance')`,
        ),
      "explicit target selected",
    );
    await waitFor(
      () =>
        js(
          `(()=>{const el=[...document.querySelectorAll('[role="dialog"] button')].find(b=>b.textContent.trim()==='确认');if(!el)return false;const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()`,
        ),
      "confirmation reachable after select closes",
    );
    await clickText("确认", '[role="dialog"] button');
    await waitFor(
      async () => (await userMessages()).length === before + 1,
      "explicit session submit",
    );
    assert.match((await userMessages()).at(-1).text, new RegExp(w.id));
    await waitFor(
      () => js(`!document.querySelector('[role="dialog"]')`),
      "agent confirmation closes",
    );
    check(
      "requestAgent requires explicit session selection and writes canonical user message with source identity",
    );
    await screenshot("widget-live");
    assert.match((await draftRead(w.id, "src/App.tsx")).content, />Mail</);
    draftHash = (await draftWrite(w.id, "src/App.tsx", code.replace(">Mail<", ">Mail revised<"), draftHash)).draftHash;
    assert.match((await draftRead(w.id, "src/App.tsx")).content, />Mail revised</);
    draftHash = (await draftWrite(w.id, "src/App.tsx", 'const bad:number="bad";export default ()=> <p>{bad}</p>', draftHash)).draftHash;
    w = (await tool("widget_commit", { id: w.id, expectedDraftHash: draftHash })).widget;
    const failed = await tool("widget_preview", { id: w.id });
    assert.equal(failed.ok, false);
    const failedInspection = await tool('widget_inspect', { id: w.id });
    assert.equal(failedInspection.ok, false, 'inspection reports build diagnostics instead of mounting a failed revision');
    assert.ok(failedInspection.diagnostics.length > 0);
    assert.equal((await api(`/studio/items/${w.id}`)).activeRevision, first);
    check("failed candidate leaves active source intact");
    await assert.rejects(
      () => draftWrite(w.id, "src/App.tsx", code.replace(">Mail<", ">Stale mail<"), first),
      /draft_conflict/,
    );
    draftHash = (await draftWrite(w.id, "src/App.tsx", code.replace(">Mail<", ">Mail revised<"), draftHash)).draftHash;
    w = (await tool("widget_commit", { id: w.id, expectedDraftHash: draftHash })).widget;
    assert.equal((await tool("widget_preview", { id: w.id })).ok, true);
    await waitFor(() => js(`Boolean(document.querySelector('[data-widget-runtime][data-presentation="workspace"] [data-widget-guest^="${w.id}:${w.headRevision}:"]'))`), 'visible workspace shows the exact preview candidate');
    await tool("widget_activate", {
      id: w.id,
      revisionHash: w.headRevision,
      expectedRevision: w.revision,
    });
    assert.equal((await api(`/studio/items/${w.id}/links`)).links.length, 1);
    check("source revision editing preserves bindings and links");
    await js(
      `import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{view:'studio'}}))`,
    );
    assert.equal((await api("/studio/items")).items.length, originalCount+1);
    await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{view:'studio',item:${JSON.stringify(w.id)}}}))`);
    await js(`import('/src/studio/client.ts').then(async m=>{const {router}=await import('/src/main.tsx');await m.invalidateStudioItems(router.options.context.queryClient)})`);
    await click('button[aria-label="更多操作"]');
    assert.equal(await js(`Boolean([...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent.trim() === '复制' || item.textContent.trim() === '停止'))`), false);
    await clickText('版本历史', '[role="menuitem"]');
    await waitFor(() => js(`Boolean([...document.querySelectorAll('[data-slot="dialog-content"]')].find(dialog => dialog.textContent.includes(${JSON.stringify(first.slice(0, 8))})))`), 'widget version history');
    await js(`(() => { const row = [...document.querySelectorAll('[data-slot="dialog-content"] .rounded-lg')].find(row => row.textContent.includes(${JSON.stringify(first.slice(0, 8))})); const restore = [...row.querySelectorAll('button')].find(button => button.textContent.trim() === '恢复'); restore.click(); })()`);
    await waitFor(async () => (await api(`/studio/items/${w.id}`)).activeRevision === first, 'restored widget version');
    await waitFor(async()=>{try{return (await runtime()).text.includes('Message about issue-1')}catch{return false}},'restored plugin version');
    await waitFor(() => js(`Boolean(document.querySelector('[data-studio-list] [data-studio-list-item]'))`), 'widget list shows the first widget');
    assert.equal(await js(`Boolean(document.querySelector('[data-studio-list] input[placeholder="搜索内容"]'))`), false, 'the widget filter stays hidden until the title search button opens it');
    const bounds=await js(`(()=>{const pane=document.querySelector('[data-studio]');return {width:pane.getBoundingClientRect().width,parent:pane.parentElement.getBoundingClientRect().width}})()`);
    assert.ok(Math.abs(bounds.width-bounds.parent)<2,'widget library fills main area');
    assert.equal((await api(`/studio/items/${w.id}/links`)).links.length,1);
    check('Plugin version restore preserves bindings and links; standalone widget fills main area');
    await screenshot('widget-restored');
    await js(`window.__appearanceGuest=document.querySelector('webview[data-session-id="library"][data-widget-guest^="${w.id}:"]');window.__appearanceLoads=0;window.__appearanceGuest.addEventListener('did-start-loading',()=>window.__appearanceLoads++)`);
    await click('button[aria-label="更多操作"]');
    await clickText('更换图标与颜色', '[role="menuitem"]');
    await js(`document.querySelector('[data-item-appearance-dialog] button[aria-label="天气"]').scrollIntoView({block:'nearest'})`);
    await click('[data-item-appearance-dialog] button[aria-label="天气"]');
    await click('[data-item-appearance-dialog] button[aria-label="蓝色"]');
    await click('[data-item-appearance-save]');
    await waitFor(async () => (await api(`/studio/items/${w.id}`)).icon === 'cloud-sun', 'widget appearance saved');
    await waitFor(() => js(`Boolean(document.querySelector('[data-studio-list-item=${JSON.stringify(w.id)}] .bg-blue-500'))`), 'widget list uses saved appearance');
    assert.equal((await api(`/studio/items/${w.id}`)).iconColor, 'blue');
    assert.equal(await js(`window.__appearanceGuest===document.querySelector('webview[data-session-id="library"][data-widget-guest^="${w.id}:"]')`), true, 'changing appearance keeps the native guest');
    assert.equal(await js(`window.__appearanceLoads`), 0, 'changing appearance does not reload the widget');
    check('widget icon and color persist across the list and toolbar without reloading the WebView');
    const favoriteButton = `[data-studio-detail-tab=${JSON.stringify(w.id)}] button[aria-label="收藏"]`;
    await waitFor(() => js(`Boolean(document.querySelector(${JSON.stringify(favoriteButton)})?.disabled === false)`), 'standalone widget favorite action');
    await click(favoriteButton);
    await waitFor(() => js(`Boolean(document.querySelector('[data-studio-favorite=${JSON.stringify(w.id)}]'))`), 'favorited widget appears in the sidebar');
    assert.equal((await api(`/sessions/${sessionID}/library`)).entries.find((entry) => entry.savedItemID === w.id)?.favoriteID, `studio:${w.id}`, 'sidebar marker reflects the saved favorite');
    await click(`[data-studio-detail-tab=${JSON.stringify(w.id)}] button[aria-label="取消收藏"]`);
    await waitFor(() => js(`!document.querySelector('[data-studio-favorite=${JSON.stringify(w.id)}]')`), 'removing favorite clears the sidebar marker');
    assert.equal((await api(`/sessions/${sessionID}/library`)).entries.find((entry) => entry.savedItemID === w.id)?.favoriteID || '', '', 'removing favorite persists');
    check('standalone widget can be favorited and unfavorited with a matching sidebar marker');
    await api('/providers', 'POST', {
      id: 'widget-smoke-model', displayName: 'Widget smoke', protocol: 'openai-compatible',
      baseURL: 'http://127.0.0.1:1', models: [{id: 'smoke-model'}],
    });
    await js(`(async()=>{const draft=await import('/src/state/draftStore.ts');const {router}=await import('/src/main.tsx');const keys=await import('/src/api/queryKeys.ts');router.options.context.queryClient.removeQueries({queryKey:keys.queryKeys.providers()});draft.useDraftStore.getState().setModel({provider:'widget-smoke-model',model:'smoke-model'});draft.useDraftStore.getState().setText(draft.defaultDraftKey,'保留普通对话草稿');await router.navigate({to:'/',search:{view:'studio'}})})()`);
    const beforeAuthoring = (await api('/studio/items')).items.length;
    const beforeSessions = (await api('/sessions')).sessions.length;
    assert.ok(await js(`Boolean(document.querySelector('[data-studio-list] [data-studio-create]'))`), 'create action is present in the widget sidebar');
    await click('[data-studio-list] [data-studio-create]');
    await waitFor(() => js(`Boolean(document.querySelector('[data-studio] [data-studio-empty]'))`), 'new widget shows starter choices');
    await waitFor(() => js(`Boolean(document.querySelector('[data-studio] [data-studio-recent]'))`), 'the landing offers recent widgets to continue');
    await screenshot('widget-landing');
    // Continuing a recent widget opens a conversation draft that references that widget for editing.
    const recentID = await js(`document.querySelector('[data-studio] [data-studio-recent]').dataset.studioRecent`);
    await js(`document.querySelector('[data-studio-recent=${JSON.stringify(recentID)}]').scrollIntoView({block:'center'})`);
    await click(`[data-studio-recent=${JSON.stringify(recentID)}]`);
    await waitFor(() => js(`new URL(location.href).searchParams.get('widgetDraft') === ${JSON.stringify(recentID)}`), 'continue creating opens the widget edit draft');
    await waitFor(() => js(`Array.from(document.querySelectorAll('textarea')).some(el=>el.value.includes(${JSON.stringify(recentID)}))`), 'the edit draft references the widget');
    await click('[data-activity-entries] button[aria-label="Studio"]');
    await click('[data-studio-list] [data-studio-create]');
    await waitFor(() => js(`Boolean(document.querySelector('[data-studio] [data-studio-empty]'))`), 'back on the widget landing');
    await click('[data-widget-template="blank"]');
    await waitFor(() => js(`new URL(location.href).searchParams.get('widgetDraft') === 'new'`), 'new widget draft route');
    assert.equal(await js(`new URL(location.href).searchParams.get('session')`), null);
    assert.equal((await api('/sessions')).sessions.length, beforeSessions, 'new action must not create a session');
    await waitFor(() => js(`Array.from(document.querySelectorAll('textarea')).some(el=>el.value.includes('创建一个小组件'))`), 'new widget prompt visible in composer');
    assert.equal(await js(`import('/src/state/draftStore.ts').then(m=>m.useDraftStore.getState().drafts[m.defaultDraftKey]?.text)`), '保留普通对话草稿');
    assert.equal((await api('/studio/items')).items.length, beforeAuthoring, 'new action must not create a blank widget');
    check('new widget opens an isolated draft without creating a session or widget');
    const empty = await api('/studio/items', 'POST', {kind:'widget', name:'待完成小组件'});
    await js(`import('/src/studio/client.ts').then(async m=>{const {router}=await import('/src/main.tsx');await m.invalidateStudioItems(router.options.context.queryClient)})`);
    await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.navigate({to:'/',search:{view:'studio',item:${JSON.stringify(empty.id)}}})})()`);
    await waitFor(() => js(`Boolean(document.querySelector('[data-studio-detail-tab=${JSON.stringify(empty.id)}] h2')?.textContent.includes('待完成小组件'))`), 'empty widget detail');
    assert.equal(await js(`document.querySelector('[data-studio-tab=${JSON.stringify(empty.id)}]')?.dataset.selected`), 'true', 'the selected widget has a top toolbar tab');
    await click(`[data-studio-list-item=${JSON.stringify(w.id)}]`);
    await waitFor(() => js(`new URL(location.href).searchParams.get('item') === ${JSON.stringify(w.id)}`), 'sidebar opens another widget');
    const retainedGuestID = await js(`document.querySelector('webview[title="Combined plugin widget"]')?.getWebContentsId()`);
    assert.ok(retainedGuestID > 0, 'opened widget has a mounted guest');
    await click(`[data-studio-list-item=${JSON.stringify(empty.id)}]`);
    await waitFor(() => js(`document.querySelectorAll('[data-studio] [data-studio-tab]').length === 2`), 'two open widgets have tabs');
    assert.equal(await js(`document.querySelectorAll('[data-studio] > header [data-studio-tab]').length`), 2, 'widget tabs remain in the page toolbar');
    assert.equal(await js(`Boolean(document.querySelector('.pudding-session-rail-surface [data-studio-list]')) && document.querySelector('[data-studio] > header').getBoundingClientRect().left >= document.querySelector('.pudding-session-rail-surface').getBoundingClientRect().right - 1`), true, 'widget list fills the shell sidebar left of the page toolbar');
    assert.equal(await js(`(() => {
      const header = document.querySelector('[data-studio] > header');
      const strip = header.querySelector('.pudding-workspace-tabs-scroll');
      const tabEnd = [...strip.querySelectorAll('[data-studio-tab]')].at(-1).getBoundingClientRect().right;
      const stripEnd = strip.getBoundingClientRect().right;
      const headerEnd = header.getBoundingClientRect().right;
      const hit = document.elementFromPoint((stripEnd + headerEnd) / 2, header.getBoundingClientRect().top + header.getBoundingClientRect().height / 2);
      return stripEnd <= tabEnd + 2 && headerEnd - stripEnd > 24 && Boolean(hit?.closest('.drag-region'))
        && getComputedStyle(hit.closest('.drag-region')).getPropertyValue('-webkit-app-region') === 'drag';
    })()`), true, 'tabs fit their contents and leave the blank titlebar draggable');
    // One leading divider: after the toggle while collapsed, on the widget list's boundary while
    // expanded, with the first tab the same distance after it.
    const leading = () => js(`(() => {
      const dividers = document.querySelectorAll('.pudding-toolbar-leading-divider'), divider = dividers[0]?.getBoundingClientRect();
      const tab = document.querySelector('[data-studio] > header [data-studio-tab]')?.getBoundingClientRect();
      return {dividers:dividers.length, left:divider?.left, gap:tab && divider ? tab.left - divider.right : null,
        toggleRight:document.querySelector('.pudding-rail-toggle button').getBoundingClientRect().right,
        sidebarRight:document.querySelector('.pudding-session-rail-surface')?.getBoundingClientRect().right ?? null};
    })()`);
    await click('.pudding-rail-toggle button[aria-label="收起边栏"]');
    await waitFor(() => js(`!document.querySelector('[data-studio-list]')`), 'sidebar toggle hides the widget list');
    const collapsedLeading = await leading();
    await click('.pudding-rail-toggle button[aria-label="展开边栏"]');
    // The list mounts as the slide starts; the toolbar tabs keep moving until the slide ends.
    await waitFor(() => js(`Boolean(document.querySelector('.pudding-session-rail-surface [data-studio-list]')) && !document.querySelector('[data-sidebar-animating]')`), 'sidebar toggle restores the widget list');
    const expandedLeading = await leading();
    assert.ok(collapsedLeading.dividers === 1 && collapsedLeading.left > collapsedLeading.toggleRight, `collapsed widget toolbar divider follows the toggle: ${JSON.stringify(collapsedLeading)}`);
    assert.ok(expandedLeading.dividers === 1 && Math.abs(expandedLeading.left - (expandedLeading.sidebarRight - 1)) < 0.5, `expanded widget toolbar divider sits on the list boundary: ${JSON.stringify(expandedLeading)}`);
    assert.ok(Math.abs(collapsedLeading.gap - expandedLeading.gap) < 0.5, `widget tabs keep the same gap after the divider: ${JSON.stringify({collapsedLeading, expandedLeading})}`);
    assert.equal(await js(`document.querySelector('[data-studio-tab=${JSON.stringify(empty.id)}]')?.dataset.selected`), 'true');
    assert.equal(await js(`document.querySelector('webview[title="Combined plugin widget"]')?.getWebContentsId()`), retainedGuestID, 'hidden widget keeps its guest');
    await click(`[data-studio-tab=${JSON.stringify(w.id)}] .pudding-workspace-tab-select`);
    await waitFor(() => js(`new URL(location.href).searchParams.get('item') === ${JSON.stringify(w.id)}`), 'tab switches widget');
    assert.equal(await js(`document.querySelector('webview[title="Combined plugin widget"]')?.getWebContentsId()`), retainedGuestID, 'switching back reuses the guest');
    await js(`document.querySelector('[data-studio-tab=${JSON.stringify(w.id)}] .pudding-workspace-tab-select').focus()`);
    await click(`[data-studio-tab=${JSON.stringify(w.id)}] .pudding-workspace-tab-close`);
    await waitFor(() => js(`new URL(location.href).searchParams.get('item') === ${JSON.stringify(empty.id)}`), 'closing selected tab selects neighbour');
    assert.equal(await js(`document.querySelectorAll('[data-studio] > header [data-studio-tab]').length`), 1, 'the remaining widget keeps its top tab');
    check('widget library tabs reopen from the sidebar, switch and close independently');
    // Archiving from the sidebar closes the tab without confirmation and retains the resource.
    const scratch = await api('/studio/items', 'POST', {kind:'widget', name:'侧栏操作小组件'});
    await js(`import('/src/studio/client.ts').then(async m=>{const {router}=await import('/src/main.tsx');await m.invalidateStudioItems(router.options.context.queryClient)})`);
    const scratchItem = `[data-studio-list-item=${JSON.stringify(scratch.id)}]`;
    const scratchAction = (label) => `[data-sidebar="menu-item"]:has(${scratchItem}) button[aria-label="${label}"]`;
    const hoverScratch = async () => {
      const point = await js(`(()=>{const r=document.querySelector(${JSON.stringify(scratchItem)}).getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
      const zoom = window.webContents.getZoomFactor();
      window.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(point.x * zoom), y: Math.round(point.y * zoom) });
      await waitFor(() => js(`getComputedStyle(document.querySelector(${JSON.stringify(scratchAction('归档'))})).opacity === '1'`), 'hover shows the widget quick actions');
    };
    await click(scratchItem);
    await waitFor(() => js(`document.querySelector('[data-studio-tab=${JSON.stringify(scratch.id)}]')?.dataset.selected === 'true'`), 'sidebar opens the new widget in a tab');
    await hoverScratch();
    await click(scratchAction('更换图标与颜色'));
    await js(`document.querySelector('[data-item-appearance-dialog] button[aria-label="天气"]').scrollIntoView({block:'nearest'})`);
    await click('[data-item-appearance-dialog] button[aria-label="天气"]');
    await click('[data-item-appearance-save]');
    await waitFor(async () => (await api(`/studio/items/${scratch.id}`)).icon === 'cloud-sun', 'sidebar appearance action saves the icon');
    await waitFor(() => js(`!document.querySelector('[data-item-appearance-dialog]')`), 'appearance dialog closes after saving');
    // The click itself moves the pointer onto the item; the first hover already checked that the actions appear.
    await click(scratchAction('归档'));
    await waitFor(async () => (await api('/studio/items?scope=archived')).items.some((item) => item.id === scratch.id), 'sidebar archives the widget');
    await waitFor(() => js(`!document.querySelector('[role="alertdialog"]') && !document.querySelector(${JSON.stringify(scratchItem)}) && !document.querySelector('[data-studio-tab=${JSON.stringify(scratch.id)}]') && new URL(location.href).searchParams.get('item') === ${JSON.stringify(empty.id)}`), 'archiving the open widget closes its tab and selects the neighbour');
    check('widget sidebar quick actions change the icon and archive without confirmation');
    await screenshot('widget-empty-redesign');
    await click(`[data-studio-list-item=${JSON.stringify(w.id)}]`);
    await click(`[data-studio-list-item=${JSON.stringify(empty.id)}]`);
    // Dragging the first tab right onto its neighbour swaps them, like the workspace tabs.
    const tabOrder = () => js(`[...document.querySelectorAll('[data-studio] > header [data-studio-tab]')].map(tab=>tab.dataset.studioTab)`);
    const orderBeforeDrag = await tabOrder();
    const dragPoints = await js(`[...document.querySelectorAll('[data-studio] > header [data-studio-tab] .pudding-workspace-tab-select')].slice(0, 2).map(el => {
      const r = el.getBoundingClientRect(), x = r.x + r.width * 0.7, y = r.y + r.height / 2;
      if (!el.contains(document.elementFromPoint(x, y))) throw new Error('Drag handle is obscured');
      return {x: Math.round(x), y: Math.round(y)};
    })`);
    window.webContents.sendInputEvent({ type: 'mouseMove', ...dragPoints[0] });
    window.webContents.sendInputEvent({ type: 'mouseDown', ...dragPoints[0], button: 'left', clickCount: 1 });
    window.webContents.sendInputEvent({ type: 'mouseMove', x: dragPoints[0].x + 12, y: dragPoints[0].y, button: 'left' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    window.webContents.sendInputEvent({ type: 'mouseMove', x: dragPoints[1].x + 20, y: dragPoints[1].y, button: 'left' });
    await new Promise((resolve) => setTimeout(resolve, 150));
    window.webContents.sendInputEvent({ type: 'mouseUp', x: dragPoints[1].x + 20, y: dragPoints[1].y, button: 'left', clickCount: 1 });
    await waitFor(async () => JSON.stringify(await tabOrder()) === JSON.stringify([...orderBeforeDrag].reverse()), 'dragging a widget tab right swaps it with its neighbour');
    // dnd-kit swallows clicks for 50ms after a drop so the drop cannot also activate a tab.
    await new Promise((resolve) => setTimeout(resolve, 100));
    check('widget library tabs reorder by dragging');
    const openWidgetTabs = await tabOrder();
    assert.equal(openWidgetTabs.length, 2, 'two widget tabs are open before visiting a conversation');
    const libraryGuestID = await js(`document.querySelector('webview[title="Combined plugin widget"]')?.getWebContentsId()`);
    assert.ok(libraryGuestID > 0, 'the open library widget has a guest before visiting a conversation');
    await click('[data-activity-entries] button[aria-label="对话"]');
    await click(`[data-session-item-id=${JSON.stringify(sessionID)}]`);
    await waitFor(() => js(`new URL(location.href).searchParams.get('session') === ${JSON.stringify(sessionID)} && !document.querySelector('[data-studio]')?.checkVisibility()`), 'session navigation hides the widget library');
    // Opening a conversation hands focus to its input, even with the workspace overview open beside it.
    await waitFor(() => js(`document.activeElement?.matches('[data-chat-pane-role="primary"] textarea')`), 'opening a conversation focuses its input');
    await click('[data-activity-entries] button[aria-label="Studio"]');
    await waitFor(() => js(`new URL(location.href).searchParams.get('item') === ${JSON.stringify(empty.id)}`), 'returning to the widget library restores its selection');
    assert.deepEqual(await js(`[...document.querySelectorAll('[data-studio] > header [data-studio-tab]')].map(tab=>tab.dataset.studioTab)`), openWidgetTabs, 'both open widget tabs survive visiting a conversation');
    assert.equal(await js(`Boolean(document.querySelector('[data-studio] [data-widget-template]'))`), false, 'returning to the selected widget does not show the new-widget template picker');
    await waitFor(() => js(`[...document.querySelectorAll('[data-studio-detail-tab=${JSON.stringify(empty.id)}] button')].some(button => button.textContent.includes('继续描述'))`), 'selected widget detail returns after the conversation');
    // Like browser tabs, an open widget keeps its guest across view switches instead of reloading.
    assert.equal(await js(`document.querySelector('webview[title="Combined plugin widget"]')?.getWebContentsId()`), libraryGuestID, 'open library widget keeps its guest across a conversation');
    check('widget library retains its open tabs, selected widget and guests across a conversation');
    await click('[data-activity-entries] button[aria-label="对话"]');
    await waitFor(() => js(`new URL(location.href).searchParams.get('session') === ${JSON.stringify(sessionID)} && !document.querySelector('[data-studio]')?.checkVisibility() && Boolean(document.querySelector('.pudding-session-rail-surface [data-session-item-id]'))`), 'sessions entry returns to the conversation');
    await click('[data-activity-entries] button[aria-label="Studio"]');
    await waitFor(() => js(`[...document.querySelectorAll('[data-studio-detail-tab=${JSON.stringify(empty.id)}] button')].some(button => button.textContent.includes('继续描述'))`), 'widget entry returns to the selected widget');
    check('activity rail switches between the conversation and the widget library without losing either');
    await clickText('继续描述');
    await waitFor(() => js(`new URL(location.href).searchParams.get('widgetDraft') === ${JSON.stringify(empty.id)}`), 'existing widget draft route');
    assert.equal((await api('/sessions')).sessions.length, beforeSessions, 'continuing an empty widget must not create a session');
    await waitFor(() => js(`Array.from(document.querySelectorAll('textarea')).some(el=>el.value.includes(${JSON.stringify(empty.id)}))`), 'existing widget ID visible in composer');
    assert.equal((await api('/studio/items')).items.length, beforeAuthoring+1);
    check('empty widget draft retains its canonical ID without creating a session');
    await waitFor(() => js(`!document.querySelector('button[aria-label="发送"]')?.disabled`), 'widget draft model ready');
    await click('button[aria-label="发送"]');
    await waitFor(() => js(`Boolean(new URL(location.href).searchParams.get('session'))`), 'first send creates widget authoring session');
    const editSessionID = await js(`new URL(location.href).searchParams.get('session')`);
    assert.equal((await api(`/sessions/${editSessionID}`)).activeMode, 'code');
    assert.equal((await api('/sessions')).sessions.length, beforeSessions+1);
    await waitFor(async () => (await api(`/sessions/${editSessionID}/turns?limit=1`)).turns.length > 0, 'widget draft submitted');
    assert.equal(await js(`import('/src/state/draftStore.ts').then(m=>m.useDraftStore.getState().drafts[m.defaultDraftKey]?.text)`), '保留普通对话草稿');
    check('first send creates a Code session and submits the widget request');
    const starter = await tool('widget_draft_open', {name:'Report starter', template:'report', clientRequestID: crypto.randomUUID()});
    assert.equal(starter.widget.icon, 'chart-column');
    assert.equal(starter.widget.iconColor, 'teal');
    assert.deepEqual(starter.draft.files.slice().sort(), ['src/App.tsx', 'widget.json']);
    const starterSource = await api(`/studio/items/${starter.widget.id}/draft/file?path=src%2FApp.tsx`);
    assert.match(starterSource.content, /Untitled report/);
    assert.equal(starterSource.draftHash, starter.draft.draftHash);
    check('template opening seeds editable files in the persistent widget draft');
    const starterRevision = await tool('widget_commit', {id:starter.widget.id, expectedDraftHash:starter.draft.draftHash});
    await js(`import('/src/main.tsx').then(m=>m.router.options.context.queryClient.removeQueries({queryKey:['widget-build',${JSON.stringify(starter.widget.id)},${JSON.stringify(starterRevision.revisionHash)}]}))`);
    const directInspection = await toolRaw('widget_inspect', {id:starter.widget.id, revisionHash:starterRevision.revisionHash});
    const directResult = JSON.parse(directInspection.content.find(c=>c.type==='text').text);
    assert.equal(directResult.build.ok, true);
    assert.equal(directInspection.content.filter(c=>c.type==='image' && c.mimeType==='image/png').length, 1, 'inspection builds and captures a revision without widget_preview');
    check('inspection prepares an uncached revision without a separate preview call');
    for (const [template, icon, emptyText] of [
      ['tasks', 'list-checks', 'No tasks yet'],
      ['timeline', 'calendar-days', 'No events yet'],
    ]) {
      const opened = await tool('widget_draft_open', { name: `${template} starter`, template, clientRequestID: crypto.randomUUID() });
      assert.equal(opened.widget.icon, icon);
      let draftHash = opened.draft.draftHash;
      if (template === 'tasks') {
        // Hidden guests can stop producing animation frames. Inspection must
        // still wait for the real React tree and capture its rendered contents.
        const file = await api(`/studio/items/${opened.widget.id}/draft/file?path=src%2FApp.tsx`);
        const written = await draftWrite(opened.widget.id, 'src/App.tsx', `${file.content}\nwindow.requestAnimationFrame = () => 0;\n`, draftHash);
        draftHash = written.draftHash;
      }
      const committed = await tool('widget_commit', { id: opened.widget.id, expectedDraftHash: draftHash });
      const inspected = await toolRaw('widget_inspect', { id: opened.widget.id, revisionHash: committed.revisionHash });
      const result = JSON.parse(inspected.content.find(c => c.type === 'text').text);
      assert.equal(result.build.ok, true);
      assert.ok(result.runtime.text.includes(emptyText));
      assert.equal(inspected.content.filter(c => c.type === 'image' && c.mimeType === 'image/png').length, 1);
    }
    check('consecutive task list and timeline inspections capture mounted content even without animation frames');
    const staticManifest = JSON.stringify({schemaVersion:1, sdkVersion:'1', entry:'src/App.tsx', sources:{}, operations:{}});
    const switchWidgets = [];
    for (let index = 1; index <= 6; index++) {
      const name = `Switch widget ${index}`;
      const created = await api('/studio/items', 'POST', {kind:'widget', name});
      let draft = await api(`/studio/items/${created.id}/draft`, 'POST', {});
      draft = await draftWrite(created.id, 'widget.json', staticManifest, draft.draftHash);
      const source = index === 1
        ? `import {useState} from 'react';export default function App(){const [count,setCount]=useState(0);return <main><button onClick={()=>setCount(value=>value+1)}>Increment</button><span data-count>{count}</span></main>}`
        : `export default function App(){return <main>${name}</main>}`;
      draft = await draftWrite(created.id, 'src/App.tsx', source, draft.draftHash);
      await api(`/studio/items/${created.id}/draft/commit`, 'POST', {expectedDraftHash:draft.draftHash, clientRequestID:crypto.randomUUID()});
      switchWidgets.push({id:created.id, name});
    }
    await js(`import('/src/studio/client.ts').then(async m=>{const {router}=await import('/src/main.tsx');await m.invalidateStudioItems(router.options.context.queryClient)})`);
    await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{view:'studio'}}))`);
    await waitFor(() => js(`Boolean(document.querySelector('[data-studio-list]'))`), 'widget library ready for multi-tab switch');
    await js(`window.__widgetSwitchErrors=[];window.addEventListener('error',event=>window.__widgetSwitchErrors.push(event.error?.stack||event.message))`);
    for (const item of switchWidgets) {
      await click(`[data-studio-list-item=${JSON.stringify(item.id)}]`);
      await waitFor(() => js(`Boolean(document.querySelector('webview[title=${JSON.stringify(item.name)}][data-widget-ready="true"]'))`), `${item.name} native guest ready`, 30000);
      if (item === switchWidgets[0]) {
        await js(`window.__firstWidgetWebview=document.querySelector('webview[title=${JSON.stringify(item.name)}]');window.__firstWidgetGuestID=window.__firstWidgetWebview.getWebContentsId();window.__firstWidgetDestroyed=false;window.__firstWidgetWebview.addEventListener('destroyed',()=>{window.__firstWidgetDestroyed=true})`);
        await js(`window.__firstWidgetWebview.executeJavaScript("document.querySelector('button').click()")`);
        await waitFor(() => js(`window.__firstWidgetWebview.executeJavaScript("document.querySelector('[data-count]').textContent === '1'")`), 'first widget changes its own React state');
      }
    }
    const firstSwitch = switchWidgets[0];
    await js(`document.querySelector('[data-studio-tab=${JSON.stringify(firstSwitch.id)}] .pudding-workspace-tab-select').scrollIntoView({block:'nearest',inline:'nearest'})`);
    await click(`[data-studio-tab=${JSON.stringify(firstSwitch.id)}] .pudding-workspace-tab-select`);
    await waitFor(() => js(`new URL(location.href).searchParams.get('item') === ${JSON.stringify(firstSwitch.id)}`), 'switch back to first mounted widget');
    assert.deepEqual(await js(`window.__widgetSwitchErrors`), [], 'returning to the first of six live widgets does not throw');
    assert.equal(await js(`document.querySelector('webview[title=${JSON.stringify(firstSwitch.name)}]')?.dataset.widgetReady`), 'true');
    assert.equal(await js(`window.__firstWidgetWebview===document.querySelector('webview[title=${JSON.stringify(firstSwitch.name)}]')`), true, 'the original WebView element stays mounted');
    assert.equal(await js(`window.__firstWidgetWebview.getWebContentsId()`), await js(`window.__firstWidgetGuestID`), 'the original native guest survives the tab switch');
    assert.equal(await js(`window.__firstWidgetDestroyed`), false, 'the first widget guest was never detached');
    assert.equal(await js(`window.__firstWidgetWebview.executeJavaScript("document.querySelector('[data-count]').textContent")`), '1', 'widget React state survives switching tabs');
    check('six mounted widget tabs switch back to the first with its native guest and React state intact');
    window.setContentSize(850, 820);
    await waitFor(() => js(`innerWidth === 850`), 'widget tab strip resized to a narrower window');
    const shrunkTabs = await js(`[...document.querySelectorAll('[data-studio-tab]')].map(tab=>tab.getBoundingClientRect().width)`);
    assert.ok(shrunkTabs.every(width => width < 112), `widget tabs should shrink together: ${JSON.stringify(shrunkTabs)}`);
    window.setContentSize(672, 820);
    await waitFor(() => js(`innerWidth === 672`), 'widget tab strip resized past its minimum width');
    await waitFor(() => js(`Boolean(document.querySelector('[data-studio] .pudding-workspace-tabs-scroll')?.style.maskImage?.includes('calc(100% - 14px)'))`), 'right edge shows a scroll mask');
    assert.equal(await js(`document.querySelector('[data-studio] .pudding-workspace-tabs-scroll').scrollLeft`), 0, 'selected first tab stays at the leading edge');
    await js(`{const strip=document.querySelector('[data-studio] .pudding-workspace-tabs-scroll');strip.scrollLeft=strip.scrollWidth}`);
    await waitFor(() => js(`document.querySelector('[data-studio] .pudding-workspace-tabs-scroll')?.style.maskImage?.startsWith('linear-gradient(to right, transparent 0')`), 'left edge shows a scroll mask');
    // The landing page unmounts the strip while keeping the same tabs and guests.
    // Reopening an existing tab must attach the mask listeners to the new strip.
    const tabsBeforeLanding = await tabOrder();
    const tabMask = () => js(`(() => {
      const strip = document.querySelector('[data-studio] .pudding-workspace-tabs-scroll');
      const mask = strip?.style.maskImage || '';
      return {left:mask.startsWith('linear-gradient(to right, transparent 0'), right:mask.includes('calc(100% - 14px)'), scrollLeft:strip?.scrollLeft};
    })()`);
    await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{view:'studio'}}))`);
    await waitFor(() => js(`!document.querySelector('[data-studio] .pudding-workspace-tabs-scroll')`), 'Studio landing unmounts the tab strip');
    await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{view:'studio',item:${JSON.stringify(firstSwitch.id)}}}))`);
    await waitFor(async () => { const mask = await tabMask(); return !mask.left && mask.right && mask.scrollLeft === 0; }, 'reopened strip restores the right-edge mask');
    assert.deepEqual(await tabOrder(), tabsBeforeLanding, 'reopening preserves the same tab list and order');
    await js(`{const strip=document.querySelector('[data-studio] .pudding-workspace-tabs-scroll');strip.scrollLeft=strip.scrollWidth}`);
    await waitFor(async () => { const mask = await tabMask(); return mask.left && !mask.right; }, 'reopened strip responds to scrolling to the trailing edge');
    await js(`document.querySelector('[data-studio] .pudding-workspace-tabs-scroll').scrollLeft=0`);
    await waitFor(async () => { const mask = await tabMask(); return !mask.left && mask.right; }, 'reopened strip responds to scrolling back to the leading edge');
    check('Studio landing round-trip rebinds scroll masks without changing the tab list');
    await waitFor(() => js(`(()=>{try{window.__firstWidgetWebview.getZoomFactor();return true}catch{return false}})()`), 'widget native guest ready after narrow resize');
    assert.equal(await js(`window.__firstWidgetWebview.getWebContentsId()`), await js(`window.__firstWidgetGuestID`), 'resizing does not recreate the native guest');
    assert.equal(await js(`window.__firstWidgetDestroyed`), false, 'resizing never detached the first widget guest');
    await screenshot('widget-tabs-narrow');
    assert.equal(await js(`window.__firstWidgetWebview.executeJavaScript("document.querySelector('[data-count]').textContent")`), '1', 'resizing and scrolling tabs preserve widget state');
    check('widget tabs shrink and fade at scroll edges without resetting the mounted widget');
    fs.writeFileSync(
      path.join(reportDir, "widget-evidence.json"),
      JSON.stringify(
        { sourceRevision: first, calls, writes, inspection: inspected.runtime },
        null,
        2,
      ),
    );
  } finally {
    await new Promise((resolve) => {
      upstream.close(resolve);
      upstream.closeAllConnections();
    });
  }
};
