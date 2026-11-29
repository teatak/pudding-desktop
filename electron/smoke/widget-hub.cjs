const { hubWidgetDirectory } = require("./hub-widget-source.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID, createHash } = require("node:crypto");
const { webContents } = require("electron");

module.exports = async ({ api, js, waitFor, check, screenshot, token, window }) => {
  const hub = process.env.PUDDING_HUB_DIR;
  assert.ok(hub, "Set PUDDING_HUB_DIR to the Hub source checkout");
  const q = JSON.stringify,
    sha = (s) => createHash("sha256").update(s).digest("hex");
  const registryURL =
    "https://teatak.github.io/pudding-hub/extensions/widgets/registry.json";
  const registry = {
      kind: "pudding.widget.registry",
      schemaVersion: 2,
      name: "fixtures",
      title: { en: "Widgets" },
      items: [],
    },
    downloads = {};
  function distribution(name) {
    const dir = hubWidgetDirectory(hub, name);
    const manifest = JSON.parse(
      fs.readFileSync(path.join(dir, "manifest.json"), "utf8"),
    );
    const files = {};
    function read(folder) {
      for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
        const p = path.join(folder, entry.name);
        if (entry.isDirectory()) read(p);
        else
          files[
            path.relative(path.join(dir, "source"), p).split(path.sep).join("/")
          ] = fs.readFileSync(p, "utf8");
      }
    }
    read(path.join(dir, "source"));
    return {
      kind: "pudding.widget.source-package",
      schemaVersion: 2,
      ...manifest,
      icon: manifest.icon ? "data:image/svg+xml;base64," + fs.readFileSync(path.join(dir, manifest.icon)).toString("base64") : undefined,
      source: { files },
      fileHashes: Object.fromEntries(
        Object.entries(files).map(([k, v]) => [k, sha(v)]),
      ),
    };
  }
  const packages = Object.fromEntries(
    ["shared-todo", "gomoku"].map((name) => [
      name,
      distribution(name),
    ]),
  );
  // Exercise the exact shipped candidate SDK/host path while its guest is hidden.
  packages.gomoku.source.files["src/App.tsx"] += "\nObject.assign(window, {__smokeCandidates: () => pudding.interaction.candidates(), __smokeState: () => pudding.state.read(), __smokeRun: () => pudding.interaction.read(), __smokeMove: (input: Parameters<typeof move>[0]) => pudding.interaction.handle(c => move(input,c)), __smokeFailResumeOnce: () => {const resume = pudding.interaction.resume; pudding.interaction.resume = () => {pudding.interaction.resume = resume; return Promise.reject(new Error('Game is paused'));};}});\n";
  packages.gomoku.fileHashes["src/App.tsx"] = sha(packages.gomoku.source.files["src/App.tsx"]);
  packages['shared-todo'].source.files['src/App.tsx'] += `
import { pudding as testSDK } from '@pudding/widget';
Object.assign(window, {__todoRead:()=>testSDK.storage.read(),__todoEdit:edit,__todoConflictOnce:()=>{
 const write=testSDK.storage.write;
 testSDK.storage.write=async input=>{testSDK.storage.write=write;const saved=await testSDK.storage.read();
 await write({expectedVersion:saved.version,data:{...saved.data,concurrentMarker:'retained'}});return write(input);};
}});`;
  packages['shared-todo'].fileHashes['src/App.tsx']=sha(packages['shared-todo'].source.files['src/App.tsx']);
  for (const [name, pkg] of Object.entries(packages)) {
    const raw = q(pkg),
      url = `https://teatak.github.io/pudding-hub/widgets/${name}.json`;
    downloads[url] = raw;
    registry.items.push({
      id: pkg.id,
      title: pkg.title,
      description: pkg.description,
      icon: pkg.icon,
      releases: [
        {
          version: pkg.version,
          package: url,
          packageHash: sha(raw),
          requires: pkg.requires,
        },
      ],
    });
  }
  downloads[registryURL] = q(registry);
  downloads["https://teatak.github.io/pudding-hub/index.json"] = fs.readFileSync(path.join(hub, "index.json"), "utf8");
  await js(
    `(()=>{const original=window.fetch.bind(window),files=${q(downloads)};window.fetch=(input,options)=>typeof input==='string'&&files[input]?Promise.resolve(new Response(files[input],{headers:{'content-type':'application/json'}})):original(input,options)})()`,
  );
  const refresh = () =>
    js(
      `import('/src/main.tsx').then(({router})=>router.options.context.queryClient.invalidateQueries())`,
    );
  const navigate = (search) =>
    js(
      `import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:${q(search)}}))`,
    );
  async function guest(item, session = "library") {
    const selector = `webview[data-session-id="${session}"][data-widget-guest^="${item.id}:"][data-widget-ready="true"]`;
    await waitFor(
      () => js(`!!document.querySelector(${q(selector)})`),
      "ready guest",
    );
    return webContents.fromId(
      await js(`document.querySelector(${q(selector)}).getWebContentsId()`),
    );
  }
  await navigate({ view: "studio" });
  await waitFor(
    () => js("!!document.querySelector('[data-widget-catalog]')"),
    "catalog entry",
  );
  await js("document.querySelector('[data-widget-catalog]').click()");
  await waitFor(
    () => js("document.querySelectorAll('[data-hub-widget]').length===2"),
    "two catalog entries",
  );
  assert.equal(await js("!!document.querySelector('[role=dialog]')"),false);
  assert.equal(await js("!!document.querySelector('[data-widget-source-heading]')"),false);
  await waitFor(()=>js("Array.from(document.querySelectorAll('[data-hub-widget] img')).filter(e=>e.complete&&e.naturalWidth>0).length===2"),"original widget artwork rendered");
  check("Library displays widget artwork and hides the single source heading");
  await waitFor(()=>js("document.querySelector('[data-widget-catalog]').dataset.active==='true' && document.querySelector('[data-studio-create]').dataset.active==='false'"),"catalog sidebar selection");
  window.webContents.sendInputEvent({type:"mouseMove",x:800,y:200});
  const catalogShot = async (name) => {
    await js("(async()=>{document.activeElement?.blur();await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))})()");
    // Native capture can still hold the preceding compositor frame after a
    // theme or route change has already reached the renderer DOM.
    await new Promise(resolve => setTimeout(resolve, 150));
    await screenshot(name);
  };
  await catalogShot("widget-hub-catalog");
  await js("import('/src/theme/theme.ts').then(m=>m.setTheme('light'))");
  await waitFor(()=>js("!document.documentElement.classList.contains('dark')"),"light catalog");
  await catalogShot("widget-hub-catalog-light");
  const libraryBounds = window.getBounds();
  window.setSize(820, 800);
  await js("import('/src/i18n/index.ts').then(m=>m.setLocale('en'))");
  const catalogEnglishTitle=await js("import('/src/i18n/index.ts').then(m=>m.translate('studio.hub.title','en'))");
  await waitFor(()=>js(`document.querySelector('[data-widget-library]')?.querySelector('h1,h2')?.textContent===${q(catalogEnglishTitle)} && innerWidth<900`),"narrow English catalog");
  await catalogShot("widget-hub-catalog-narrow");
  window.setBounds(libraryBounds);
  await js("Promise.all([import('/src/i18n/index.ts').then(m=>m.setLocale('zh-CN')),import('/src/theme/theme.ts').then(m=>m.setTheme('dark'))])");
  const catalogChineseTitle=await js("import('/src/i18n/index.ts').then(m=>m.translate('studio.hub.title','zh-CN'))");
  await waitFor(()=>js(`document.querySelector('[data-widget-library]')?.querySelector('h1,h2')?.textContent===${q(catalogChineseTitle)} && document.documentElement.classList.contains('dark')`),"restore catalog locale and theme");
  await js(
    `document.querySelector('[data-hub-widget="${packages["shared-todo"].id}"] [data-hub-install]').click()`,
  );
  let todo;
  await waitFor(async () => {
    todo = (await api("/studio/items")).items.find(
      (i) => i.origin?.packageID === packages["shared-todo"].id,
    );
    return !!todo?.activeRevision;
  }, "installed Todo activated");
  assert.equal(todo.icon, packages["shared-todo"].icon);
  const todoPage = await guest(todo);
  await waitFor(
    () => todoPage.executeJavaScript("!!document.querySelector('#new-task:not(:disabled)')"),
    "Todo UI",
  );
  await todoPage.executeJavaScript("document.querySelector('input').focus()");
  await todoPage.insertText("Shared task");
  await waitFor(
    () =>
      todoPage.executeJavaScript(
        "document.querySelector('input').value==='Shared task'&&!document.querySelector('form button').disabled",
      ),
    "Todo ready to submit",
  );
  const submitPoint = await todoPage.executeJavaScript(
    "(()=>{const r=document.querySelector('form button').getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()",
  );
  for (const type of ["mouseMove", "mouseDown", "mouseUp"])
    todoPage.sendInputEvent({
      type,
      ...submitPoint,
      ...(type === "mouseMove" ? {} : { button: "left", clickCount: 1 }),
    });
  await waitFor(
    async () =>
      ((await api(`/studio/items/${todo.id}/data`)).data.tasks || []).length ===
      1,
    "Todo persistent write",
  );
  check(
    "Hub library installs source package, compiles and activates it; real Todo UI persists tasks",
  );
  await navigate({view:"studio",widgetLibrary:"browse"});
  await waitFor(()=>js(`!!document.querySelector('[data-hub-widget="${packages["shared-todo"].id}"]')`),"installed catalog entry");
  assert.deepEqual(await js(`Array.from(document.querySelector('[data-hub-widget="${packages["shared-todo"].id}"]').querySelectorAll('button')).map(e=>e.textContent)`),["打开"]);
  await catalogShot("widget-hub-installed-catalog");
  await navigate({view:"studio",widgetLibrary:"installed"});
  await waitFor(()=>js(`!!document.querySelector('[data-hub-installed="${todo.id}"]')`),"added item shown");
  await catalogShot("widget-hub-added");
  assert.equal(await js(`!!document.querySelector('[data-hub-installed="${todo.id}"] [data-hub-uninstall]')`),true);
  assert.equal(await js(`!!document.querySelector('[data-hub-installed="${todo.id}"] [data-hub-archive]')`),false);
  check("Installed originals offer uninstall instead of archive");

  const externalURL="https://third.test/widgets/registry.json";
  await js(`(()=>{const original=window.fetch.bind(window);window.fetch=(input,options)=>input===${q(externalURL)}?Promise.resolve(new Response(${q(q({...registry,name:"third",title:{en:"Third-party library"}}))})):original(input,options)})()`);
  await navigate({view:"studio",widgetLibrary:"sources"});
  await waitFor(()=>js("!!document.querySelector('[data-widget-source-url]')"),"source form");
  await js(`(()=>{const input=document.querySelector('[data-widget-source-url]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${q(externalURL)});input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await js("document.querySelector('[data-widget-source-add]').click()");
  let externalSource;
  await waitFor(async()=>{externalSource=(await api('/studio/widget-sources')).sources.find(s=>s.url===externalURL);return !!externalSource;},"external source saved");
  await waitFor(()=>js("document.querySelectorAll('[data-hub-widget]').length===4"),"both catalogs shown together");
  assert.deepEqual(await js("Array.from(document.querySelectorAll('[data-widget-source-heading]')).map(e=>e.textContent)"),["Pudding 官方","Third-party library"]);
  assert.equal(await js("!!document.querySelector('[data-widget-source-heading] svg, [data-widget-source-heading] button')"),false);
  assert.equal(await js("(()=>{const g=document.querySelectorAll('[data-hub-source]');return g[1].getBoundingClientRect().top>=g[0].getBoundingClientRect().bottom})()"),true);
  await catalogShot("widget-hub-multiple-sources");
  // Search spans both catalogs; one unavailable source leaves the other visible.
  const searchCatalog = async (value) => js(`(()=>{const input=document.querySelector('[data-widget-library] input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${q(value)});input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await searchCatalog("五子棋");
  await waitFor(()=>js("document.querySelectorAll('[data-hub-widget]').length===2"),"search matches both sources");
  await searchCatalog("no-matching-widget");
  await waitFor(()=>js("document.querySelectorAll('[data-hub-widget]').length===0 && document.querySelectorAll('[data-hub-source]').length===0"),"single empty result across sources");
  await searchCatalog("");
  await waitFor(()=>js("document.querySelectorAll('[data-hub-widget]').length===4"),"clear search restores both sources");
  await js(`(()=>{const original=window.fetch.bind(window);window.fetch=(input,options)=>window.__hubSourceUnavailable&&input===${q(externalURL)}?Promise.resolve(new Response('Unavailable',{status:503})):original(input,options);window.__hubSourceUnavailable=true;})()`);
  await js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.invalidateQueries({queryKey:['widget-catalog',${q(externalURL)}]}))`);
  await waitFor(()=>js(`!!document.querySelector('[data-hub-source="${externalSource.id}"] [role=alert]')`),"source failure is shown in its group");
  assert.equal(await js("document.querySelectorAll('[data-hub-source=official] [data-hub-widget]').length"),2);
  await js("window.__hubSourceUnavailable=false");
  await js(`Array.from(document.querySelector('[data-hub-source="${externalSource.id}"]').querySelectorAll('button')).find(e=>e.textContent==='重试').click()`);
  await waitFor(()=>js(`!document.querySelector('[data-hub-source="${externalSource.id}"] [role=alert]')`),"source retry succeeds");
  check("Sources stack in order, search covers all groups and a source failure does not hide other catalogs");
  await js(`document.querySelector('[data-hub-source="${externalSource.id}"] [data-hub-widget="${packages["shared-todo"].id}"] [data-hub-install]').click()`);
  let externalItem;
  await waitFor(async()=>{externalItem=(await api('/studio/items')).items.find(i=>i.origin?.registryURL===externalURL);return !!externalItem?.activeRevision;},"third-party widget added");
  assert.notEqual(externalItem.id,todo.id);
  assert.equal((await api(`/studio/items/${externalItem.id}/data`)).version,0);
  await navigate({view:"studio",widgetLibrary:"sources"});
  await waitFor(()=>js(`!!document.querySelector('[data-widget-source="${externalSource.id}"]')`),"external source row");
  await catalogShot("widget-hub-sources");
  await js(`document.querySelector('[data-widget-source="${externalSource.id}"] [data-widget-source-remove]').click()`);
  await waitFor(async()=>!(await api('/studio/widget-sources')).sources.some(s=>s.id===externalSource.id),"external source removed");
  assert.equal((await api('/studio/items')).items.some(i=>i.id===todo.id),true);
  assert.equal((await api('/studio/items')).items.some(i=>i.id===externalItem.id),true);
  check("Third-party catalog connection, isolated same-name package installation and source removal preserve widgets");
  const install = async (name, mode = "install", item) => {
    const pkg = packages[name],
      raw = q(pkg);
    return api("/studio/items/install", "POST", {
      packageJSON: raw,
      packageHash: sha(raw),
      registryURL,
      packageID: pkg.id,
      version: pkg.version,
      mode,
      clientRequestID: randomUUID(),
      locale: "en",
      ...(item ? { itemID: item.id, expectedRevision: item.revision } : {}),
    });
  };
  assert.equal((await install("shared-todo")).id, todo.id);
  await api("/providers", "POST", {
    id: "gomoku-relay", displayName: "Fixture relay", brand: "buzzhive",
    protocol: "openai-compatible", baseURL: "http://127.0.0.1:9",
    models: [{id:"deepseek-flash",contextWindow:120000}],
  });
  const first = await api("/sessions", "POST", {
      provider: "gomoku-relay",
      model: "deepseek-flash",
      title: "Hub player A $& $$ {result}",
    }),
    second = await api("/sessions", "POST", {
      provider: "gomoku-relay",
      model: "deepseek-flash",
      title: "Hub player B",
    });
  const call = (name, args = {}, sid = first.id) =>
    js(
      `import('/src/mcp/widgetInteractionTools.ts').then(m=>m.createWidgetInteractionTools(${q(token)}).find(t=>t.name===${q(name)}).handler(${q({ ...args, _pudding_session_id: sid })}))`,
    );
  const data = (r) => {
    assert.ok(!r.isError, q(r));
    return JSON.parse(r.content[0].text);
  };
  async function open(item, split = false, scope = first.id) {
    const mount = await api(
      `/sessions/${scope}/studio/items/${item.id}/open`,
      "POST",
      {},
    );
    await refresh();
    await js(
      `(async()=>{const w=await import('/src/state/workspaceStore.ts');w.setWorkspaceOpen(${q(scope)},true);w.setWorkspaceActiveTab(${q(scope)},${q("studio:" + mount.id)});const {router}=await import('/src/main.tsx');await router.navigate({to:'/',search:${q({session:scope,...(split?{split:second.id}:{})})}})})()`,
    );
    return guest(item, scope);
  }
  let page = await open(todo);
  let target;
  async function getTarget(item) {
    let found;
    await waitFor(async () => {
      found = data(await call("widget_targets")).targets.find(
        (t) => t.itemID === item.id,
      );
      return !!found;
    }, "model target");
    return found;
  }
  target = await getTarget(todo);
  async function invoke(name, input = {}, sid = first.id) {
    const observed = data(
      await call("widget_observe", { targetID: target.targetID }, sid),
    );
    return data(
      await call(
        "widget_invoke",
        {
          targetID: target.targetID,
          name,
          input,
          expectedStateVersion: observed.stateVersion,
        },
        sid,
      ),
    );
  }
  await invoke("addTasks", { titles: ["From interface"] });
  await waitFor(
    () => page.executeJavaScript("document.querySelectorAll('li').length===2"),
    "Todo interface update",
  );
  assert.equal(
    (await api(`/studio/items/${todo.id}/data`)).data.tasks.length,
    2,
  );
  check(
    "same Todo data is shared between Studio and a session; optional interfaces and UI use the same list",
  );
  const sourceCall=(name,args)=>js(`Promise.all([import('/src/mcp/widgetSourceTools.ts'),import('/src/main.tsx')]).then(([m,{router}])=>m.createWidgetSourceTools(${q(token)},router.options.context.queryClient).find(t=>t.name===${q(name)}).handler(${q({...args,_pudding_session_id:first.id})}))`);
  const forked=data(await sourceCall('widget_draft_open',{id:todo.id,clientRequestID:randomUUID()}));
  assert.notEqual(forked.widget.id,todo.id);
  assert.equal(forked.widget.origin.copy,true);
  assert.notEqual(forked.widget.name,todo.name);
  assert.ok(forked.widget.name.includes('副本'));
  // Existing UI-created copies can share the original's name; provenance stays visible.
  await api(`/studio/items/${forked.widget.id}`,'PATCH',{name:todo.name,expectedRevision:forked.widget.revision});
  assert.equal((await api(`/studio/items/${forked.widget.id}/data`)).data.tasks.length,2);
  const sameCopy=data(await sourceCall('widget_draft_open',{id:forked.widget.id}));
  assert.equal(sameCopy.widget.id,forked.widget.id);
  const copiedDraft=await api(`/studio/items/${forked.widget.id}/draft/file`,'PUT',{path:'src/App.tsx',content:packages['shared-todo'].source.files['src/App.tsx']+'\n// custom copy',expectedDraftHash:forked.draft.draftHash});
  await sourceCall('widget_commit',{id:forked.widget.id,expectedDraftHash:copiedDraft.draftHash});
  const copiedData=await api(`/studio/items/${forked.widget.id}/data`);
  await api(`/studio/items/${forked.widget.id}/data`,'PUT',{revisionHash:forked.widget.activeRevision,expectedVersion:copiedData.version,data:{tasks:[]}});
  assert.equal((await api(`/studio/items/${todo.id}/data`)).data.tasks.length,2);
  assert.equal((await api(`/studio/items/${todo.id}`)).headRevision,todo.headRevision);
  const personal=await api('/studio/items','POST',{kind:'widget',name:'Personal'});
  assert.equal(data(await sourceCall('widget_draft_open',{id:personal.id})).widget.id,personal.id);
  check('Only LLM draft editing forks downloaded originals; copy data stays independent');
  // Catalog update becomes the default, but both existing pages keep their guests.
  const originalGuestID = page.id;
  const libraryGuestID = (await guest(todo)).id;
  packages["shared-todo"].version = "1.1.0";
  packages["shared-todo"].source.files["src/App.tsx"] = packages["shared-todo"].source.files["src/App.tsx"].replace('<main className="td-app">', '<main className="td-app" data-upgrade="new">');
  packages["shared-todo"].fileHashes["src/App.tsx"] = sha(packages["shared-todo"].source.files["src/App.tsx"]);
  const newRaw = q(packages["shared-todo"]);
  const release = registry.items.find(e=>e.id===packages["shared-todo"].id).releases[0];
  release.version = "1.1.0";
  release.packageHash = sha(newRaw);
  await js(`(()=>{const original=window.fetch.bind(window),files=${q({[registryURL]:q(registry),[release.package]:newRaw})};window.fetch=(input,options)=>files[input]?Promise.resolve(new Response(files[input])):original(input,options)})()`);
  await navigate({view:"studio",widgetLibrary:"browse"});
  await refresh();
  await waitFor(()=>js(`Array.from(document.querySelector('[data-hub-widget="${packages["shared-todo"].id}"]')?.querySelectorAll('button')||[]).some(e=>e.hasAttribute('data-hub-update'))`),"catalog upgrade available");
  await js(`Array.from(document.querySelector('[data-hub-widget="${packages["shared-todo"].id}"]').querySelectorAll('button')).find(e=>e.hasAttribute('data-hub-update')).click()`);
  let upgraded;
  await waitFor(async()=>{upgraded=await api(`/studio/items/${todo.id}`);return upgraded.activeRevision!==todo.activeRevision&&upgraded.activeRevision===upgraded.headRevision;},"catalog builds and activates new default");
  assert.equal((await guest(todo)).id,libraryGuestID);
  await navigate({view:"studio",item:todo.id});
  await waitFor(()=>js("!!document.querySelector('[data-widget-update]')"),"old page update notice");
  assert.match(await js("document.querySelector('[data-widget-update]').textContent"),/已有新版本.*重新加载.*可能会丢失当前页面状态/);
  await screenshot("widget-upgrade-notice");
  await js("Array.from(document.querySelector('[data-widget-update]').querySelectorAll('button')).find(e=>e.textContent==='稍后').click()");
  await waitFor(()=>js("!Array.from(document.querySelectorAll('[data-widget-update]')).some(e=>e.getBoundingClientRect().height>0)"),"later dismisses visible notice");
  assert.equal((await guest(todo)).id,libraryGuestID);
  page=await open(todo);
  assert.equal(page.id,originalGuestID);
  await invoke("addTasks",{titles:["Old version after upgrade"]});
  assert.equal((await api(`/studio/items/${todo.id}/data`)).data.tasks.length,3);
  check("Catalog upgrade activates a default without replacing old guests; Later keeps the old page usable");
  const newMount=await api(`/sessions/${second.id}/studio/items/${todo.id}/open`,"POST",{});
  await refresh();
  await js(`(async()=>{const w=await import('/src/state/workspaceStore.ts');w.setWorkspaceOpen(${q(second.id)},true);w.setWorkspaceActiveTab(${q(second.id)},${q("studio:"+newMount.id)});const {router}=await import('/src/main.tsx');await router.navigate({to:'/',search:{session:${q(second.id)}}})})()`);
  const newPage=await guest(todo,second.id);
  await waitFor(()=>newPage.executeJavaScript("!!document.querySelector('[data-upgrade=new]')"),"new session uses new version");
  const newTarget=data(await call("widget_targets",{},second.id)).targets.find(t=>t.itemID===todo.id);
  const observed=data(await call("widget_observe",{targetID:newTarget.targetID},second.id));
  data(await call("widget_invoke",{targetID:newTarget.targetID,name:"addTasks",input:{titles:["New version after upgrade"]},expectedStateVersion:observed.stateVersion},second.id));
  assert.equal((await api(`/studio/items/${todo.id}/data`)).data.tasks.length,4);
  page=await open(todo);
  assert.equal(page.id,originalGuestID);
  await js("document.querySelector('[data-widget-update] [data-widget-reload-update]').click()");
  await waitFor(async()=>{page=await guest(todo,first.id);return page.id!==originalGuestID;},"explicit reload replaces just the selected guest");
  await waitFor(()=>page.executeJavaScript("!!document.querySelector('[data-upgrade=new]')"),"reloaded source mounted");
  assert.equal((await guest(todo)).id,libraryGuestID);
  assert.equal((await guest(todo,second.id)).id,newPage.id);
  assert.equal((await api(`/studio/items/${todo.id}/data`)).data.tasks.length,4);
  check("New pages use the latest source and share storage; Reload switches only its own page");
  // Library UI checks can stop before the Todo and Gomoku application suites.
  if (process.env.PUDDING_WIDGET_HUB_CATALOG_ONLY === "1") return;
  page=await open(todo,true);
  target=await getTarget(todo);
  await require('./todo.cjs')({api,js,page,otherPage:newPage,showOther:()=>open(todo,false,second.id),showCurrent:()=>open(todo,true),invoke,call,target,todo,waitFor,check,screenshot,window});
  async function activate(name) {
    let item = await install(name);
    const built = await js(
      `import('/src/studio/client.ts').then(m=>m.buildWidget(${q(token)},${q(item.id)},${q(item.headRevision)}))`,
    );
    assert.equal(built.ok, true, q(built.diagnostics));
    return api(`/studio/items/${item.id}/activate`, "POST", {
      expectedRevision: item.revision,
      revisionHash: item.headRevision,
    });
  }
  let blackSessionID, whiteSessionID;
  async function start() {
    await waitFor(()=>page.executeJavaScript("!document.querySelector('#start').disabled"),"candidates loaded");
      assert.equal(await page.executeJavaScript("document.querySelectorAll('.gd-player').length"),2);
      assert.equal(await page.executeJavaScript("!!document.querySelector('dialog')"),false);
      const candidates = await page.executeJavaScript("window.__smokeCandidates()");
      assert.deepEqual(candidates.preferredSessionIDs,[first.id,second.id]);
      assert.equal(candidates.sessions.find(s=>s.id===first.id).model.id,"deepseek-flash");
      assert.ok(candidates.sessions.find(s=>s.id===first.id).model.icon.startsWith("data:image/svg+xml,"));
      const modelIcons=await js("import('/src/components/BrandIcons.tsx').then(m=>({deepseek:m.brandIconDataURL('deepseek'),openai:m.brandIconDataURL('openai'),profile:m.brandIconDataURL('buzzhive')}))");
      assert.equal(candidates.sessions.find(s=>s.id===first.id).model.icon,modelIcons.deepseek);
      assert.equal(candidates.sessions.find(s=>s.id===second.id).model.icon,modelIcons.deepseek);
      assert.notEqual(modelIcons.deepseek,modelIcons.profile);
      await js(`import('/src/state/workspaceStore.ts').then(w=>w.setWorkspaceOpen(${q(first.id)},false))`);
      await waitFor(()=>js(`document.querySelector('webview[data-session-id="${first.id}"][data-widget-guest^="${gomoku.id}:"]')?.closest('[data-widget-runtime]')?.dataset.presentation==='standby'`),"hidden widget");
      assert.deepEqual((await page.executeJavaScript("window.__smokeCandidates()")).preferredSessionIDs,[first.id,second.id]);
      await js(`import('/src/state/workspaceStore.ts').then(w=>w.setWorkspaceOpen(${q(first.id)},true))`);
      check("Gomoku reads real model metadata and hidden candidate reads keep available conversations");
    await page.executeJavaScript("document.querySelector('#start').click()");
    await waitFor(()=>page.executeJavaScript("!!document.querySelector('dialog[open]')"),"manually supplement internal conversations");
    assert.equal(await page.executeJavaScript("document.querySelectorAll('[data-session]:checked').length"),0,"internal conversations are not automatically selected");
    for (const id of [first.id,second.id]) await page.executeJavaScript(`document.querySelector('[data-session="${id}"]').click()`);
    await page.executeJavaScript("document.querySelector('.gd-picker-actions .is-primary').click()");
    await waitFor(()=>page.executeJavaScript("document.querySelectorAll('.gd-player[data-player-id^=participant]').length===2"),"invitation ready; players still confirm readiness");
    assert.equal(await page.executeJavaScript("!!document.querySelector('dialog')"),false,"manual conversations start through the existing notification flow");
    await waitFor(async()=>data(await call("widget_targets",{},second.id)).targets.some(t=>t.targetID===target.targetID),"second session connected");
    target=await getTarget(gomoku);
    const initial = (await invoke("readBoard")).result;
    assert.equal(initial.phase,"lobby");
      assert.equal(initial.self.seats.length,1);
      assert.equal(initial.self.ready,false);
      assert.equal(initial.turn,null);
      assert.equal(initial.yourTurn,false);
      blackSessionID=initial.self.seats[0]==="Black"?first.id:second.id;
      whiteSessionID=blackSessionID===first.id?second.id:first.id;
      const observed=data(await call("widget_observe",{targetID:target.targetID}));
      assert.ok(!observed.interfaces.some(i=>["joinSeat","leaveSeat"].includes(i.name)));
      assert.notEqual(initial.seats.Black.participantID,initial.seats.White.participantID);
      for(const [sid,color] of [[blackSessionID,"Black"],[whiteSessionID,"White"]]) {
        let invitation;
        await waitFor(async()=>{
          invitation=(await api(`/sessions/${sid}/messages`)).messages.map(m=>m.metadata?.widgetNotification).findLast(n=>n&&n.runID===target.runID&&n.topic==='invitation');
          return !!invitation;
        },"personal assigned-color invitation");
        assert.equal(invitation.data.assignedColor,color);
        assert.match(invitation.summary,color==='Black'?/你执黑棋/:/你执白棋/);
        assert.match(invitation.message,/name:"ready"/);
        assert.doesNotMatch(invitation.message,/joinSeat|leaveSeat/);
      }
      await invoke("ready");
      const own=(await invoke("readBoard",{},second.id)).result;
      assert.equal(own.self.seats.length,1);
      assert.equal(own.self.ready,false);
      assert.notEqual(own.self.seats[0],initial.self.seats[0]);
      const reading=data(await call("widget_observe",{targetID:target.targetID})).page.text;
      assert.match(reading,/本方已就绪 · 等待对手/);
      assert.match(reading,/就绪后请确认准备/);
      const readyAt=Date.now();
      await invoke("ready",{},second.id);
      const waiting=(await invoke("readBoard")).result;
      assert.equal(waiting.phase,"countdown");
      const tooEarly=await call("widget_invoke",{targetID:target.targetID,name:"placeStone",input:{row:1,column:"A"},expectedStateVersion:(await invoke("readBoard")).stateVersion});
      assert.equal(tooEarly.isError,true);
      await waitFor(()=>page.executeJavaScript("document.querySelector('.gd-game-title strong')?.textContent==='黑方回合'"),"three second countdown");
      assert.ok(Date.now()-readyAt>=2900);
  }
  const geometry = () => page.executeJavaScript("(()=>{const board=document.querySelector('.gd-wood').getBoundingClientRect();return {board:{x:board.x,y:board.y,width:board.width,height:board.height},cards:Array.from(document.querySelectorAll('.gd-player')).map(e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})}})()");
  async function assertResultBroadcast(item) {
    const current = await getTarget(item);
    let run;
    await waitFor(async () => {
      run = await js(`import('/src/studio/widgetRunClient.ts').then(m=>m.getWidgetRun(${q(token)},${q(current.runID)}))`);
      return run.receipts.some(r=>r.topic==='result'&&r.deliveries.filter(d=>d.turnID).every(d=>d.status==='completed') && r.deliveries.filter(d=>d.turnID).length===2);
    }, 'game result processed in both conversations');
    const result = run.receipts.find(r=>r.topic==='result');
    assert.equal(result.audience.kind,'all');
    assert.equal(result.delivery,'request-action');
    assert.ok(result.summary);
    assert.equal(result.deliveries.length,3); // Human plus two sessions.
    for (const session of [first,second]) {
      const turns = (await api(`/sessions/${session.id}/turns`)).turns;
      const replies = turns.filter(t=>t.messages.some(m=>m.metadata?.widgetAction?.notificationID===result.id&&m.metadata.widgetAction.runID===current.runID));
      assert.equal(replies.length,1);
      assert.equal(replies[0].status,'completed');
    }
  }
  const gomoku = await activate("gomoku");
  assert.equal(gomoku.icon, packages.gomoku.icon);
  await navigate({view:"studio",item:gomoku.id});
  page=await guest(gomoku);
  await waitFor(()=>page.executeJavaScript("!document.querySelector('#start').disabled"),"empty Studio candidates");
  assert.equal(await page.executeJavaScript("document.querySelectorAll('.gd-undecided').length"),2);
  assert.equal(await page.executeJavaScript("document.querySelectorAll('.gd-side-badge .gd-black').length"),0);
  assert.deepEqual(await page.executeJavaScript("Array.from(document.querySelectorAll('.gd-side-badge')).map(e=>e.textContent)"),["待定","待定"]);
  assert.deepEqual(await page.executeJavaScript("Array.from(document.querySelectorAll('.gd-player-name')).map(e=>e.textContent)"),["等待棋手","等待棋手"]);
  const waitingGeometry = await geometry(), waitingCards = waitingGeometry.cards;
  assert.equal(waitingCards[0].height, waitingCards[1].height);
  assert.ok(Math.abs(waitingGeometry.board.width-waitingGeometry.board.height)<1,"comment space does not stretch the square board");
  await screenshot("widget-hub-gomoku-waiting-dark");
  await js("import('/src/theme/theme.ts').then(m=>m.setTheme('light'))");
  await waitFor(()=>page.executeJavaScript("getComputedStyle(document.body).backgroundColor==='rgb(255, 255, 255)'"),"white light game background");
  await screenshot("widget-hub-gomoku-waiting-light");
  await js("import('/src/theme/theme.ts').then(m=>m.setTheme('dark'))");
  await waitFor(()=>page.executeJavaScript("getComputedStyle(document.body).backgroundColor==='oklch(0.19 0 0)'"),"Pudding dark conversation background");
  check("Empty seats remain undecided, both waiting cards align, and game backgrounds match Pudding in both themes");
  page = await open(gomoku, true);
  target = await getTarget(gomoku);
  const narrowReady = await geometry();
  await start();
  assert.equal(await page.executeJavaScript("!!document.querySelector('#replay-start')"),false,"replay is unavailable before the game ends");
  assert.deepEqual(await geometry(),narrowReady,"readiness and countdown preserve board position and card heights");
  const playingGeometry = await geometry();
  await waitFor(()=>page.executeJavaScript("!!document.querySelector('.is-turn .gd-think-time')&&document.querySelector('.is-turn .gd-think-time').textContent!=='00:00'"),"thinking timer increments");
  const thinkAt=(await invoke("readBoard")).result;
  assert.equal(thinkAt.moveCount,0);
  await screenshot("widget-hub-gomoku-thinking");
  assert.deepEqual(await geometry(),playingGeometry,"thinking clock does not change card or board geometry");
  target = await getTarget(gomoku);
  await navigate({session:first.id,split:second.id});
  await waitFor(()=>js("document.querySelectorAll('[data-chat-pane-role] textarea').length===2"),"split composers mounted");
  assert.equal(await js("document.querySelectorAll('[data-chat-pane-role=primary] .pudding-composer-mascot-anchor').length"),0);
  assert.equal(await js("document.querySelectorAll('[data-chat-pane-role=split] .pudding-composer-mascot-anchor').length"),0);
  check("primary and split conversations retain their composers without assistant mascots");
  await waitFor(()=>page.executeJavaScript("window.__smokeRun().receipts.some(n=>n.topic==='move'&&n.deliveries.some(d=>d.status==='completed'))"),"model response can finish without placing a stone");
  page = await open(gomoku, true);
  await waitFor(()=>js(`document.querySelector('webview[data-session-id="${first.id}"][data-widget-guest^="${gomoku.id}:"]')?.closest('[data-widget-runtime]')?.dataset.presentation==='workspace'`),"visible game before human controls");
  const receiptsBefore=await page.executeJavaScript("window.__smokeRun().receipts.length");
  const pauseGeometry=await geometry();
  await page.executeJavaScript("document.querySelector('#pause').click()");
  await waitFor(()=>page.executeJavaScript("!!document.querySelector('#resume:not(:disabled)') && window.__smokeState().data.position.turnStartedAt===null"),"game paused and clock committed");
  const paused=await page.executeJavaScript("window.__smokeState()");
  const frozen=await page.executeJavaScript("document.querySelector('.gd-think-time').textContent");
  await new Promise(r=>setTimeout(r,1100));
  assert.equal(await page.executeJavaScript("document.querySelector('.gd-think-time').textContent"),frozen);
  const rejected=await call("widget_invoke",{targetID:target.targetID,name:"placeStone",input:{column:"H",row:8},expectedStateVersion:paused.version});
  assert.equal(rejected.isError,true);
  assert.equal(await page.executeJavaScript("window.__smokeMove({column:'H',row:8}).catch(e=>e.message)"),"Game is paused");
  await page.executeJavaScript("window.__smokeFailResumeOnce();document.querySelector('#resume').click()");
  await waitFor(()=>page.executeJavaScript("document.querySelector('[role=alert] span')?.textContent==='对局已暂停，请先继续对局'"),"retained game error");
  const errorGeometry=await geometry();
  for(const [locale,button,error] of [["en","Continue","Game is paused"],["zh-TW","繼續對局","對局已暫停，請先繼續對局"],["zh-CN","继续对局","对局已暂停，请先继续对局"]]) {
    await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${q(locale)}))`);
    await waitFor(()=>page.executeJavaScript(`document.querySelector('#resume')?.textContent===${q(button)}`),"game follows host locale "+locale);
    assert.deepEqual(await page.executeJavaScript("window.__smokeState()"),paused);
    assert.equal(await page.executeJavaScript("document.querySelector('[role=alert] span').textContent"),error);
    assert.deepEqual(await geometry(),errorGeometry);
  }
  await page.executeJavaScript("document.querySelector('[role=alert] .is-text').click()");
  assert.deepEqual(await geometry(),pauseGeometry);
  await screenshot("widget-hub-gomoku-paused");
  await page.executeJavaScript("document.querySelector('#resume').click()");
  await waitFor(()=>page.executeJavaScript("!!document.querySelector('#pause:not(:disabled)') && window.__smokeState().data.position.turnStartedAt!==null"),"game continued");
  assert.equal(await page.executeJavaScript("window.__smokeState().data.position.turnElapsedMS"),paused.data.position.turnElapsedMS);
  assert.equal(await page.executeJavaScript("window.__smokeRun().receipts.length"),receiptsBefore+1,"explicit continue reactivates an ended attempt exactly once");
  const realCoordinates=data(await call("widget_observe",{targetID:target.targetID}));
  assert.equal(realCoordinates.interfaces.find(i=>i.name==='placeStone').inputSchema.properties.column.type,'string');
  const numeric=await call('widget_invoke',{targetID:target.targetID,name:'placeStone',input:{row:8,column:8},expectedStateVersion:realCoordinates.stateVersion});
  assert.equal(numeric.isError,true);
  check("Pause freezes time and blocks human/model moves; locale switches live without changing the board; continue wakes the unfinished turn; placeStone rejects numeric columns");
  const self=(await invoke("readBoard",{},second.id)).result;
  assert.equal(self.self.name,"Hub player B");
  assert.deepEqual(self.self.seats,[second.id===blackSessionID?"Black":"White"]);
  assert.equal(self.self.ready,true);
  assert.equal(self.yourTurn,second.id===blackSessionID);
  const moveFromNotice = async (input, sid, move) => {
    let notice;
    await waitFor(async () => {
      const history = await api(`/sessions/${sid}/messages`);
      notice = history.messages.map(m=>m.metadata?.widgetNotification).findLast(n=>n && n.runID===target.runID && n.topic==='move' && n.data?.moveCount===move);
      return !!notice;
    }, 'move notification includes current public board');
    assert.equal(notice.targetID,target.targetID);
    assert.ok(Number.isInteger(notice.stateVersion));
    assert.equal(notice.data.board.text.split("\n").length,16);
    assert.equal(notice.data.turn,sid===blackSessionID?'Black':'White');
    let expected=notice.stateVersion;
    let response=await call('widget_invoke',{targetID:notice.targetID,name:'placeStone',input,expectedStateVersion:expected},sid);
    if(response.isError && JSON.parse(response.content[0].text).error.code==='widget_state_conflict') {
      const current=await invoke('readBoard',{},sid);
      assert.equal(current.result.moveCount,move);
      expected=current.stateVersion;
      response=await call('widget_invoke',{targetID:notice.targetID,name:'placeStone',input,expectedStateVersion:expected},sid);
    }
    const result=data(response);
    assert.equal(notice.data.history,undefined);
    assert.equal(notice.data.color,undefined);
    assert.match(notice.message,/widget_invoke/);
    assert.match(notice.message,/resign/);
    assert.equal(result.result.board,undefined);
    assert.equal(result.result.history,undefined);
    assert.equal(result.result.moveCount,move+1);
    assert.deepEqual(result.result.lastMove,{...input,stone:sid===blackSessionID?'B':'W'});
    assert.equal(result.stateVersion,expected+1);
    return {notice,result};
  };
  // Interface and CDP entry points act on the same game.
  const opening = await moveFromNotice({row:1,column:"A",comment:"先占左下角"},blackSessionID,0);
  assert.equal(await page.executeJavaScript("document.querySelector('[data-speech-move=\"1\"]').textContent.includes('先占左下角')"),true);
  assert.match(await page.executeJavaScript("document.querySelector('[data-speech-move=\"1\"]').textContent"),/^第 1 手 · 先占左下角/);
  assert.equal(await page.executeJavaScript("document.querySelectorAll('.gd-players [data-speech-move]').length"),0,"the cards do not repeat board comments");
  assert.equal(await page.executeJavaScript("(()=>{const comment=document.querySelector('.gd-board-comment'),first=document.querySelector('[data-row=\"15\"][data-column=\"A\"]');return !!comment.querySelector('.gd-avatar img')&&!!comment.querySelector('.gd-black')&&comment.getBoundingClientRect().bottom<=first.getBoundingClientRect().top})()"),true,"comments carry the model and side icons above every board hit target");
  await new Promise(resolve=>setTimeout(resolve,250));
  await screenshot("widget-hub-gomoku-inline-comment");
  const beforeToggle=await geometry();
  await page.executeJavaScript("document.querySelector('.gd-danmaku-toggle').click()");
  assert.equal(await page.executeJavaScript("document.querySelectorAll('[data-speech-move]').length"),0);
  assert.deepEqual(await geometry(),beforeToggle);
  await page.executeJavaScript("document.querySelector('.gd-danmaku-toggle').click()");
  assert.deepEqual(await geometry(),beforeToggle);
  assert.equal(await page.executeJavaScript("document.querySelector('[data-row=\"1\"][data-column=\"A\"]').getBoundingClientRect().y > document.querySelector('[data-row=\"15\"][data-column=\"A\"]').getBoundingClientRect().y"),true);
  assert.deepEqual(await page.executeJavaScript("Array.from(document.querySelectorAll('.gd-numbers span')).map(e=>e.textContent)"),Array.from({length:15},(_,i)=>String(15-i)));
  assert.equal(opening.notice.data.history,undefined);
  const stale = await call('widget_invoke',{targetID:target.targetID,name:'placeStone',input:{row:1,column:"B"},expectedStateVersion:opening.notice.stateVersion});
  assert.equal(stale.isError,true);
  const conflict=JSON.parse(stale.content[0].text).error;
  assert.equal(conflict.code,'widget_state_conflict');
  assert.equal(conflict.executed,false);
  // A known read interface can resolve the conflict without a page screenshot.
  const reread=data(await call('widget_invoke',{targetID:target.targetID,name:'readBoard',input:{},expectedStateVersion:conflict.actualStateVersion}));
  assert.equal(reread.result.moveCount,1);
  assert.equal(reread.result.yourTurn,first.id===whiteSessionID);
  assert.equal(reread.result.history,undefined);
  const score=(await invoke("readBoard",{includeHistory:true})).result;
  assert.deepEqual(score.history,[{row:1,column:"A",stone:"B",comment:"先占左下角"}]);
  const noScore=(await invoke("readBoard",{includeHistory:false})).result;
  assert.equal(noScore.history,undefined);
  await moveFromNotice({row:15,column:"A",comment:"我在左上角"},whiteSessionID,1);
  for (let column = 2; column <= 5; column++) {
    await moveFromNotice({row:1,column:"ABCDEFGHIJKLMNO"[column-1]},blackSessionID,2*column-2);
    if (column < 5)
      await moveFromNotice({row:15,column:"ABCDEFGHIJKLMNO"[column*2-2]},whiteSessionID,2*column-1);
  }
  check('Gomoku acts directly from notification board/version, rejects stale moves and refreshes through readBoard without widget_observe');
  const board = (await invoke("readBoard",{includeHistory:true})).result;
  assert.equal(board.winner, "Black");
  assert.equal(board.moveCount, 9);
  assert.equal(board.turn,null);
  assert.equal(board.yourTurn,false);
  assert.equal(board.board.text.split("\n").length,16);
  assert.equal(board.board.text.split("\n")[15].trim().split(/\s+/).slice(1,6).join(""),"BBBBB");
  assert.deepEqual(board.lastMove,{row:1,column:"E",stone:"B"});
  assert.deepEqual(board.history.filter(m=>m.stone==="W"),[{row:15,column:"A",stone:"W",comment:"我在左上角"},{row:15,column:"C",stone:"W"},{row:15,column:"E",stone:"W"},{row:15,column:"G",stone:"W"}]);
  assert.equal(board.seats.White.name,whiteSessionID===first.id?"Hub player A $& $$ {result}":"Hub player B");
  check("Gomoku returns labelled board rows, explicit stone coordinates and the caller's own seats instead of a flat array");
  await assertResultBroadcast(gomoku);
  await waitFor(
    () =>
      page.executeJavaScript(
        "document.body.textContent.includes('wins')||document.body.textContent.includes('获胜')",
      ),
    "winner shown",
  );
  assert.equal(await page.executeJavaScript("document.querySelectorAll('.gd-win-badge').length"),1);
  assert.equal(await page.executeJavaScript("document.querySelector('.gd-win-badge').closest('.gd-player').dataset.playerId"),board.seats.Black.participantID,"WIN stamp belongs only to the winning player");
  await screenshot("widget-hub-gomoku");
  await require("./gomoku-replay.cjs")({js,page,invoke,geometry,waitFor,check,screenshot,window});
  await js(`import('/src/state/workspaceStore.ts').then(w=>w.setWorkspacePresentation(${q(first.id)},'focused'))`);
  // Standard mode already exceeds 680px; wait for the focused viewport to arrive.
  await waitFor(()=>page.executeJavaScript("innerWidth>=1000"),"focused wide widget viewport");
  const wide = await geometry();
  assert.deepEqual(wide.cards.map(c=>c.height),waitingCards.map(c=>c.height),"finished cards retain their waiting-state heights");
  assert.ok(wide.cards[0].x>=wide.board.x+wide.board.width);
  assert.equal(wide.cards[0].x,wide.cards[1].x);
  assert.ok(Math.abs(wide.cards[0].y - wide.board.y) < 1, "card top aligns with board top");
  await screenshot("widget-hub-gomoku-wide");
  await page.executeJavaScript("document.querySelector('#move-numbers').click();document.querySelector('#replay-start').click()");
  await waitFor(()=>page.executeJavaScript("!!document.querySelector('#replay-next')"),"wide replay");
  await page.executeJavaScript("document.querySelector('#replay-next').click()");
  await waitFor(()=>page.executeJavaScript("document.querySelectorAll('.gd-stone').length===1"),"wide replay first move");
  assert.deepEqual(await geometry(),wide);
  await screenshot("gomoku-replay-wide");
  check(
    "Gomoku connects both current conversations, accepts authenticated moves and per-move comments, and finishes one shared board",
  );
  await page.executeJavaScript("document.querySelector('#start').click()");
  await waitFor(()=>page.executeJavaScript("document.querySelector('.gd-game-title strong')?.textContent==='等待就绪'&&!document.querySelector('dialog')"),"rematch reuses both conversations");
  const rematch=(await invoke("readBoard")).result;
  assert.equal(rematch.round,2);
  assert.equal(rematch.moveCount,0);
  assert.equal(rematch.seats.Black.participantID,board.seats.White.participantID);
  assert.equal(rematch.seats.White.participantID,board.seats.Black.participantID);
  assert.equal(rematch.seats.Black.ready,false);
  assert.equal(rematch.seats.White.ready,false);
  assert.equal(rematch.history,undefined);
  assert.equal(await page.executeJavaScript("!!document.querySelector('.gd-replay')"),false,"new rounds leave replay");
  assert.equal(await page.executeJavaScript("document.querySelectorAll('.gd-stone-number').length"),0);
  assert.deepEqual(await geometry(),wide);
  await require("./gomoku-i18n.cjs")({api,js,page,call,invoke,target,first,second,waitFor,check,screenshot});
  const finalBoard=await page.executeJavaScript("window.__smokeState().data.position");
  page.reload();
  await waitFor(()=>page.executeJavaScript("!!document.querySelector('#resume')"),"finished Gomoku restores paused");
  assert.deepEqual(await page.executeJavaScript("window.__smokeState().data.position"),finalBoard);
  await page.executeJavaScript("document.querySelector('#resume').click()");
  await waitFor(()=>page.executeJavaScript("!document.querySelector('#resume')"),"finished game continued");
  assert.equal(await page.executeJavaScript("window.__smokeRun().receipts.length"),0);
  target=await getTarget(gomoku);
  check("Gomoku reload retains a finished result without replaying notifications");
  // A fresh single-session page fills the missing seat with the actual human.
  const originalTarget=target.targetID;
  page=await open(gomoku,false,second.id);
  await waitFor(()=>page.executeJavaScript("!document.querySelector('#start').disabled"),"human game candidates");
  target=data(await call("widget_targets",{},second.id)).targets.find(t=>t.itemID===gomoku.id&&t.targetID!==originalTarget);
  assert.ok(target);
  await page.executeJavaScript("document.querySelector('#start').click()");
  await waitFor(()=>page.executeJavaScript("!!document.querySelector('dialog[open]')"),"missing participant opens picker");
  const pickerGeometry=await page.executeJavaScript(`(()=>{const d=document.querySelector('dialog[open]'),r=d.getBoundingClientRect(),s=getComputedStyle(d);return {x:r.x,y:r.y,width:r.width,height:r.height,viewportWidth:innerWidth,viewportHeight:innerHeight,margin:s.margin,position:s.position}})()`);
  console.info('[widget-hub] picker geometry',JSON.stringify(pickerGeometry));
  assert.ok(Math.abs(pickerGeometry.x+pickerGeometry.width/2-pickerGeometry.viewportWidth/2)<=1,'player picker is horizontally centered within the widget');
  assert.ok(Math.abs(pickerGeometry.y+pickerGeometry.height/2-pickerGeometry.viewportHeight/2)<=1,'player picker is vertically centered within the widget');
  await screenshot('widget-hub-gomoku-picker-centered');
  assert.deepEqual(await page.executeJavaScript("Array.from(document.querySelectorAll('dialog input:checked')).map(e=>e.dataset.session)"),[],"single conversation is also added manually");
  await page.executeJavaScript(`document.querySelector('[data-session="${second.id}"]').click()`);
  await page.executeJavaScript("document.querySelector('[data-session=\"@me\"]').click();document.querySelector('dialog .is-primary').click()");
  await waitFor(()=>page.executeJavaScript("!!document.querySelector('#ready')"),"human assigned a color");
  const humanInitial=await geometry();
  const humanLobby=(await invoke("readBoard",{},second.id)).result;
  const humanColor=humanLobby.self.seats[0]==="Black"?"White":"Black";
  const humanMoveCount=humanColor==="Black"?1:2;
  await invoke("ready",{},second.id);
  await page.executeJavaScript("document.querySelector('#ready').click()");
  await waitFor(()=>page.executeJavaScript("!!document.querySelector('.gd-overlay')"),"human countdown");
  await page.executeJavaScript("document.querySelector('#ready').click()");
  await waitFor(()=>page.executeJavaScript("!document.querySelector('.gd-overlay')"),"cancel ready cancels countdown");
  assert.deepEqual(await geometry(),humanInitial);
  await page.executeJavaScript("document.querySelector('#ready').click()");
  if(humanColor==="White") {
    await waitFor(()=>page.executeJavaScript("window.__smokeState().data.lobby.phase==='playing'"),"model opens as black");
    await invoke("placeStone",{row:15,column:"O"},second.id);
  }
  await waitFor(()=>page.executeJavaScript("!!document.querySelector('[data-comment]:not(:disabled)')"),"human first turn");
  await page.executeJavaScript("(()=>{const input=document.querySelector('[data-comment]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'我从最下面落子');input.dispatchEvent(new Event('input',{bubbles:true}));})()");
  await page.executeJavaScript("document.querySelector('[data-row=\"1\"][data-column=\"A\"]').click()");
  await waitFor(()=>page.executeJavaScript(`document.querySelector('[data-speech-move="${humanMoveCount}"]')?.textContent==='第 ${humanMoveCount} 手 · 我从最下面落子'`),"human comment committed with move");
  const humanBoard=(await invoke("readBoard",{},second.id)).result;
  assert.deepEqual(humanBoard.lastMove,{row:1,column:"A",stone:humanColor==="Black"?"B":"W",comment:"我从最下面落子"});
  assert.equal(await page.executeJavaScript("document.querySelector('[data-comment]').value"),"");
  assert.deepEqual(await geometry(),humanInitial);
  await screenshot("widget-hub-gomoku-human");
  check("One-session game can add Me; human assigned color/ready/cancel and bottom-row move commit one comment without card or board movement");
  await js(`(()=>{const node=document.querySelector('webview[data-session-id="${second.id}"][data-widget-guest^="${gomoku.id}:"]');window.__gomokuRestoreEvents=[];for(const type of ['dom-ready','ipc-message'])node.addEventListener(type,e=>{if(type==='dom-ready'||e.channel==='pudding:widget:ready')window.__gomokuRestoreEvents.push({event:type,run:node.dataset.widgetRun});});})()`);
  page.reload();
  await waitFor(()=>page.executeJavaScript(`!!document.querySelector('#resume')&&!!document.querySelector('[data-speech-move="${humanMoveCount}"]')`),"Gomoku restores paused board and comment");
  await waitFor(()=>js("window.__gomokuRestoreEvents.some(e=>e.event==='ipc-message')"),"restored guest handshake");
  const restoredEvents=await js("window.__gomokuRestoreEvents");
  assert.ok(restoredEvents.find(e=>e.event==='ipc-message').run,"source injection's second dom-ready must retain the initialized run");
  assert.equal(await page.executeJavaScript(`document.querySelector('[data-speech-move="${humanMoveCount}"]').textContent`),`第 ${humanMoveCount} 手 · 我从最下面落子`);
  assert.deepEqual(await geometry(),humanInitial);
  await page.executeJavaScript("document.querySelector('#resume').click()");
  await waitFor(()=>page.executeJavaScript("!!document.querySelector('#pause:not(:disabled)')"),"Gomoku continues restored game");
  check("Rematch resets only the round; reload preserves seats, bottom-up board and card comments");
  target=data(await call("widget_targets",{},second.id)).targets.find(t=>t.itemID===gomoku.id&&t.targetID!==originalTarget);
  assert.ok(target,"rediscover the restored page target");
  const oldRound=await page.executeJavaScript("window.__smokeState()");
  await page.executeJavaScript("document.querySelector('#pause').click()");
  await waitFor(()=>page.executeJavaScript("!!document.querySelector('#start:not(:disabled)') && !!document.querySelector('#resume:not(:disabled)')"),"restart available while paused");
  await page.executeJavaScript("document.querySelector('#start').click()");
  await waitFor(()=>page.executeJavaScript("window.__smokeState().data.lobby.round===2 && !document.querySelector('#resume')"),"restart cancels previous round");
  const restarted=(await invoke("readBoard",{},second.id)).result;
  assert.equal(restarted.history,undefined);
  assert.equal(restarted.seats.Black.participantID,humanBoard.seats.White.participantID);
  assert.equal(restarted.seats.White.participantID,humanBoard.seats.Black.participantID);
  assert.equal(restarted.seats.Black.ready,false);
  assert.equal(restarted.seats.White.ready,false);
  assert.equal(restarted.phase,'lobby');
  const late=await call('widget_invoke',{targetID:target.targetID,name:'placeStone',input:{row:9,column:'H'},expectedStateVersion:oldRound.version},second.id);
  assert.equal(late.isError,true);
  const activeOld=await page.executeJavaScript("window.__smokeRun().receipts.filter(n=>n.id.startsWith('round-1-')).flatMap(n=>n.deliveries).filter(d=>d.active).length");
  assert.equal(activeOld,0);
  assert.deepEqual(await geometry(),humanInitial);
  check("Restart while paused reuses players, swaps colors, resets readiness/history, retires old requests and rejects late moves without moving the board");
  await navigate({view:"studio",widgetLibrary:"installed"});
  await waitFor(()=>js(`!!document.querySelector('[data-hub-installed="${forked.widget.id}"] [data-widget-origin="copy"]') && !!document.querySelector('[data-hub-installed="${todo.id}"]')`),"original and same-name copy rows");
  assert.equal(await js(`!!document.querySelector('[data-hub-installed="${todo.id}"] [data-widget-origin]')`),false);
  // Open both explicitly: the sidebar represents opened tabs, not all saved items.
  for (const id of [todo.id, forked.widget.id]) {
    if (!await js(`!!document.querySelector('[data-studio-list-item="${id}"]')`)) {
      await js(`Array.from(document.querySelector('[data-hub-installed="${id}"]').querySelectorAll('button')).find(b=>b.textContent.trim()==='打开').click()`);
      await waitFor(()=>js(`!!document.querySelector('[data-studio-list-item="${id}"]')`),"explicitly opened original/copy in sidebar");
      await navigate({view:"studio",widgetLibrary:"installed"});
      await waitFor(()=>js(`!!document.querySelector('[data-hub-installed="${id}"]')`),"return to installed library");
    }
  }
  // The sidebar lists opened tabs; provenance badges belong to the library.
  assert.equal(await js(`!!document.querySelector('[data-studio-list-item="${forked.widget.id}"]') && !!document.querySelector('[data-studio-list-item="${todo.id}"]')`),true);
  await catalogShot("widget-hub-copy-provenance");
  check('Original and same-name copy remain visibly distinct in the library; the sidebar retains both opened items');
  await navigate({view:"studio",widgetLibrary:"browse"});
  await waitFor(()=>js("document.querySelectorAll('[data-hub-widget]').length===2"),"installed catalog cards");
  await catalogShot("widget-hub-catalog-added");
};
