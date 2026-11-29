const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const { hardenManagedBrowserWebview } = require("../browser-webview-security.cjs");

test('selection updates queued in the guest cannot clear the cached selection after focus leaves', () => {
  const events=new Map(),timers=new Map(),messages=[];let text='',focused=true,sequence=0;
  const element={nodeType:1,closest:()=>null};
  const window={top:null,addEventListener(){},cancelAnimationFrame(){},setTimeout:callback=>{const id=++sequence;timers.set(id,callback);return id;},clearTimeout:id=>timers.delete(id),
    getSelection:()=>({rangeCount:1,isCollapsed:!text,anchorNode:element,focusNode:element,toString:()=>text})};
  window.top=window;
  const document={documentElement:null,hasFocus:()=>focused,addEventListener:(type,callback)=>{const list=events.get(type)||[];list.push(callback);events.set(type,list);}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../browser-preload.cjs'),'utf8'),{
    window,document,Node:{ELEMENT_NODE:1},MutationObserver:class{},
    require:()=>({contextBridge:{executeInMainWorld(){}},ipcRenderer:{on(){},send:(channel,payload)=>{if(channel==='pudding:browser:selection-changed')messages.push(payload.selectionText);}}}),
  });
  const emit=type=>{for(const callback of events.get(type)||[])callback({});};
  const flush=()=>{const callbacks=[...timers.values()];timers.clear();for(const callback of callbacks)callback();};
  emit('pointerdown');text='selected page text';emit('selectionchange');
  // A website clears its selection on blur before the pending interaction
  // timer runs. The composer must still be able to read the captured context.
  focused=false;text='';emit('selectionchange');flush();assert.deepEqual(messages,['selected page text']);
  // Returning to the guest and explicitly deselecting still clears the cache.
  focused=true;emit('pointerdown');flush();assert.deepEqual(messages,['selected page text','']);
});

test("hardens the managed browser webview before attachment", () => {
  let prevented = false;
  const preferences = {
    allowRunningInsecureContent: true,
    contextIsolation: false,
    enableBlinkFeatures: "DangerousFeature",
    experimentalFeatures: true,
    nodeIntegration: true,
    nodeIntegrationInSubFrames: true,
    nodeIntegrationInWorker: true,
    partition: "persist:pudding-default",
    plugins: true,
    preload: "/tmp/untrusted-preload.cjs",
    sandbox: false,
    webSecurity: false,
    webviewTag: true,
  };
  const params = {
    partition: "persist:pudding-default",
    preload: "file:///tmp/untrusted-preload.cjs",
    src: "about:blank",
  };
  const trustedPreloadPath = "/app/electron/browser-preload.cjs";

  assert.equal(hardenManagedBrowserWebview(
    { preventDefault: () => { prevented = true; } },
    preferences,
    params,
    "persist:pudding-default",
    trustedPreloadPath,
  ), true);
  assert.equal(prevented, false);
  assert.equal(preferences.preload, trustedPreloadPath);
  assert.equal(params.preload, undefined);
  assert.equal(preferences.contextIsolation, true);
  assert.equal(preferences.nodeIntegration, false);
  assert.equal(preferences.nodeIntegrationInSubFrames, false);
  assert.equal(preferences.nodeIntegrationInWorker, false);
  assert.equal(preferences.sandbox, true);
  assert.equal(preferences.webSecurity, true);
  assert.equal(preferences.webviewTag, false);
  assert.equal(preferences.allowRunningInsecureContent, false);
  assert.equal(preferences.experimentalFeatures, false);
  assert.equal(preferences.enableBlinkFeatures, "");
  assert.deepEqual(preferences.additionalArguments, []);
});

test("rejects unmanaged webview attachments", () => {
  for (const params of [
    { partition: "persist:other", src: "about:blank" },
    { partition: "persist:pudding-default", src: "file:///tmp/unmanaged.html" },
    { partition: "persist:pudding-default", src: "data:text/html,unmanaged" },
  ]) {
    let prevented = false;
    assert.equal(hardenManagedBrowserWebview(
      { preventDefault: () => { prevented = true; } },
      {},
      params,
      "persist:pudding-default",
    ), false);
    assert.equal(prevented, true);
  }
});

test("allows a managed tab to reattach at its current URL", () => {
  let prevented = false;
  const sourceURL = "file:///tmp/managed.html";
  assert.equal(hardenManagedBrowserWebview(
    { preventDefault: () => { prevented = true; } },
    {},
    { partition: "persist:pudding-default", src: sourceURL },
    "persist:pudding-default",
    "/app/electron/browser-preload.cjs",
    (url) => url === sourceURL,
  ), true);
  assert.equal(prevented, false);
});

test("rejects an unmanaged remote page in the managed browser partition", () => {
  let prevented = false;
  assert.equal(hardenManagedBrowserWebview(
    { preventDefault: () => { prevented = true; } },
    {},
    { partition: "persist:pudding-default", src: "https://example.com/redirected" },
    "persist:pudding-default",
    "/app/electron/browser-preload.cjs",
  ), false);
  assert.equal(prevented, true);
});

test("credential suggestions require an explicit trusted user selection", () => {
  const preload = fs.readFileSync(path.join(__dirname, "..", "browser-preload.cjs"), "utf8");
  const main = fs.readFileSync(path.join(__dirname, "..", "main.cjs"), "utf8");
  const formHandler = main.slice(
    main.indexOf('ipcMain.on("pudding:browser:credential-form"'),
    main.indexOf('ipcMain.on("pudding:browser:credential-focus"'),
  );

  assert.match(preload, /attachShadow\(\{ mode: "closed" \}\)/);
  assert.match(preload, /if \(!event\.isTrusted\) return;/);
  assert.match(preload, /pudding:browser:credential-fill-request/);
  assert.doesNotMatch(formHandler, /sendCredentialFill|credential-fill/);
});
